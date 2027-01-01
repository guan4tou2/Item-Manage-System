"""Phase 55：LINE 群組指令的呼叫慣例、權限與可見範圍（LINE API 全部 mock）。"""
from __future__ import annotations

from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import select, update

from app.clock import today_taipei
from app.db.base import _utcnow
from app.models.group import GroupMember
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.location import Location
from app.models.shopping import ShoppingEntry
from app.services import line_commands, line_webhook_service
from tests.line_helpers import (  # noqa: F401 — fixtures
    add_member,
    bind_group_via_code,
    dm,
    grp,
    line_calls_fixture,
    line_env_fixture,
    link_via_code,
    make_group,
    post_events,
    register,
    text_event,
)


# ---- 呼叫慣例（純函式）-----------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("/查 牛奶", ("find", "牛奶")),
        ("／查　牛奶", ("find", "牛奶")),  # 全形斜線與全形空白
        ("/查牛奶", ("find", "牛奶")),
        ("/ 查詢：牛奶", ("find", "牛奶")),
        ("/find milk", ("find", "milk")),
        ("/低庫存", ("low", "")),
        ("/即將到期", ("expiring", "")),
        ("/到期", ("expiring", "")),
        ("/採買", ("shopping", "")),
        ("/說明", ("help", "")),
        ("/HELP", ("help", "")),
        ("/?", ("help", "")),
        ("/綁定 abcd-efgh", ("bind", "abcd-efgh")),
        ("/到期日怎麼算", ("unknown", "到期日怎麼算")),  # 無參數指令必須整句相符
        ("/roll 1d6", ("unknown", "roll 1d6")),
    ],
)
def test_parse_addressed_group_messages(text, expected):
    command = line_commands.parse(text, in_group=True)
    assert (command.name, command.arg) == expected


@pytest.mark.parametrize(
    "text",
    ["查 牛奶", "低庫存", "今天誰去採買", "說明一下", "牛奶還有嗎", "", "   ", "/", "http://example.com/查"],
)
def test_group_chatter_is_not_addressed(text):
    assert line_commands.parse(text, in_group=True) is None


def test_mention_addresses_bot_and_is_stripped():
    mention = {"mentionees": [{"index": 0, "length": 5, "type": "user", "isSelf": True}]}
    command = line_commands.parse("@家庭助手 查 牛奶", in_group=True, mention=mention)
    assert (command.name, command.arg, command.mentioned) == ("find", "牛奶", True)
    # 提及在句尾、前面有代理對字元（index／length 以 UTF-16 code unit 計）
    mention = {"mentionees": [{"index": 7, "length": 4, "type": "user", "isSelf": True}]}
    command = line_commands.parse("查 𠮷野家 @bot", in_group=True, mention=mention)
    assert (command.name, command.arg) == ("find", "𠮷野家")
    # 只有 @bot → 說明
    mention = {"mentionees": [{"index": 0, "length": 4, "type": "user", "isSelf": True}]}
    assert line_commands.parse("@bot", in_group=True, mention=mention).name == "help"


def test_mention_of_someone_else_is_ignored():
    for mentionee in (
        {"index": 0, "length": 3, "type": "user", "userId": "Umom", "isSelf": False},
        {"index": 0, "length": 3, "type": "user", "userId": "Umom"},
        {"index": 0, "length": 4, "type": "all"},
    ):
        assert line_commands.parse("@媽媽 查 牛奶", in_group=True, mention={"mentionees": [mentionee]}) is None


def test_direct_chat_needs_no_prefix():
    assert line_commands.parse("查 牛奶", in_group=False).name == "find"
    assert line_commands.parse("低庫存", in_group=False).name == "low"
    assert line_commands.parse("你好", in_group=False).name == "unknown"
    assert line_commands.parse("", in_group=False).name == "help"


# ---- 權限與可見範圍 ---------------------------------------------------------


@pytest.fixture
async def family(client, line_calls, db_session):
    """林家（owner＋editor），已綁定 LINE 群組 Cfam；另有不相干的王家與外人。"""
    owner, owner_id = await register(client, "cmd_owner")
    editor, editor_id = await register(client, "cmd_editor")
    outsider, outsider_id = await register(client, "cmd_outsider")
    group_id = await make_group(client, owner, "林家")
    other_group = await make_group(client, outsider, "王家")
    await add_member(client, owner, group_id, "cmd_editor", "editor")
    await link_via_code(client, owner, "Uowner")
    await link_via_code(client, editor, "Ueditor")
    await link_via_code(client, outsider, "Uoutsider")
    await bind_group_via_code(client, owner, group_id, "Cfam", "Uowner")

    kitchen = Location(owner_id=UUID(owner_id), name="廚房")
    db_session.add(kitchen)
    await db_session.flush()
    fridge = Location(owner_id=UUID(owner_id), name="冰箱", parent_id=kitchen.id)
    db_session.add(fridge)
    await db_session.flush()
    today = today_taipei()
    gid, oid, eid, xid = UUID(group_id), UUID(owner_id), UUID(editor_id), UUID(outsider_id)
    shared_milk = Item(
        owner_id=oid, household_id=gid, name="鮮奶", quantity=2, unit="瓶", min_quantity=3,
        location_id=fridge.id, cost=99, notes="私房備註", hide_cost=True, hide_notes=True,
    )
    shared_rice = Item(owner_id=eid, household_id=gid, name="白米", quantity=5, unit="包", min_quantity=1)
    private_milk = Item(owner_id=oid, household_id=None, name="私人保久乳", quantity=0, min_quantity=2)
    editor_private = Item(owner_id=eid, household_id=None, name="日記用牛奶筆", quantity=1, min_quantity=5)
    other_milk = Item(owner_id=xid, household_id=UUID(other_group), name="王家鮮奶", quantity=0, min_quantity=9)
    deleted_milk = Item(owner_id=oid, household_id=gid, name="已刪除鮮奶", quantity=0, min_quantity=9, is_deleted=True)
    db_session.add_all([shared_milk, shared_rice, private_milk, editor_private, other_milk, deleted_milk])
    await db_session.flush()
    db_session.add_all([
        ItemBatch(item_id=shared_milk.id, quantity=2, expiry_date=today + timedelta(days=2)),
        ItemBatch(item_id=shared_rice.id, quantity=1, expiry_date=today - timedelta(days=3)),
        ItemBatch(item_id=shared_rice.id, quantity=4, expiry_date=today + timedelta(days=90)),
        ItemBatch(item_id=shared_rice.id, quantity=0, expiry_date=today, is_depleted=True),
        ItemBatch(item_id=private_milk.id, quantity=1, expiry_date=today + timedelta(days=1)),
        ItemBatch(item_id=other_milk.id, quantity=1, expiry_date=today + timedelta(days=1)),
        ShoppingEntry(household_id=gid, item_name="雞蛋", unit="盒", requested_quantity=3, received_quantity=1, status="partial", store="全聯"),
        ShoppingEntry(household_id=gid, item_name="已買衛生紙", unit="串", requested_quantity=1, status="purchased"),
        ShoppingEntry(household_id=gid, item_name="取消的醬油", unit="瓶", requested_quantity=1, status="cancelled"),
        ShoppingEntry(owner_id=oid, item_name="私人禮物", unit="個", requested_quantity=1, status="open"),
        ShoppingEntry(household_id=UUID(other_group), item_name="王家洗衣精", unit="瓶", requested_quantity=1, status="open"),
    ])
    await db_session.commit()
    return {
        "owner": owner, "editor": editor, "outsider": outsider, "group_id": group_id,
        "editor_id": editor_id, "calls": line_calls, "session": db_session,
    }


async def _ask(client, calls, source, text, **message_extra):
    before = len(calls.replies)
    response = await post_events(client, [text_event(source, text, **message_extra)])
    assert response.status_code == 200
    return calls.replies[-1][1] if len(calls.replies) > before else None


LEAK_WORDS = ("私人", "王家", "日記", "已刪除", "99", "私房備註")


async def test_find_returns_only_household_shared_items(client, family):
    reply = await _ask(client, family["calls"], grp("Cfam", "Ueditor"), "/查 奶")
    assert reply.splitlines()[0] == "【林家】「奶」（1）"
    assert "・鮮奶：2 瓶｜廚房 / 冰箱" in reply
    assert not any(word in reply for word in LEAK_WORDS)
    # 沒有位置的物品
    assert "・白米：5 包｜未指定位置" in await _ask(client, family["calls"], grp("Cfam", "Uowner"), "/查 白米")
    # 查無（私人物品名稱也查不到）
    assert await _ask(client, family["calls"], grp("Cfam", "Uowner"), "/查 保久乳") == "【林家】找不到「保久乳」。"
    # LIKE 萬用字元不會被當成「全部」
    assert "找不到" in await _ask(client, family["calls"], grp("Cfam", "Uowner"), "/查 %")
    assert "找不到" in await _ask(client, family["calls"], grp("Cfam", "Uowner"), "/查 _")
    # 沒給關鍵字
    assert "關鍵字" in await _ask(client, family["calls"], grp("Cfam", "Uowner"), "/查")


async def test_low_expiring_shopping_are_group_scoped(client, family):
    calls = family["calls"]
    low = await _ask(client, calls, grp("Cfam", "Ueditor"), "/低庫存")
    assert low == "【林家】低庫存（1）\n・鮮奶：剩 2 瓶（提醒數量 3）"

    expiring = await _ask(client, calls, grp("Cfam", "Ueditor"), "/即將到期")
    lines = expiring.splitlines()
    assert lines[0] == "【林家】即將到期（2）"
    assert lines[1].startswith("・白米 ×1 包：") and lines[1].endswith("已過期")
    assert lines[2].startswith("・鮮奶 ×2 瓶：") and lines[2].endswith("到期")

    shopping = await _ask(client, calls, grp("Cfam", "Ueditor"), "/採買")
    assert shopping == "【林家】待採買（1）\n・雞蛋 ×2 盒（全聯）"

    for reply in (low, expiring, shopping):
        assert not any(word in reply for word in LEAK_WORDS)


async def test_help_and_unaddressed_messages(client, family):
    calls = family["calls"]
    assert await _ask(client, calls, grp("Cfam", "Ueditor"), "/說明") == line_commands.HELP_TEXT
    # 家庭閒聊、未知的 / 指令：完全不回應
    for chatter in ("鮮奶還有嗎", "查 鮮奶", "低庫存", "/roll 1d6", "/到期日怎麼算"):
        assert await _ask(client, calls, grp("Cfam", "Ueditor"), chatter) is None
    # @bot 但看不懂 → 回說明；@bot ＋指令 → 執行
    mention = {"mentionees": [{"index": 0, "length": 4, "type": "user", "isSelf": True}]}
    assert await _ask(client, calls, grp("Cfam", "Ueditor"), "@bot 你好", mention=mention) == line_commands.HELP_TEXT
    assert "鮮奶" in await _ask(client, calls, grp("Cfam", "Ueditor"), "@bot 低庫存", mention=mention)
    # @其他人 → 不回應
    other = {"mentionees": [{"index": 0, "length": 3, "type": "user", "userId": "Umom", "isSelf": False}]}
    assert await _ask(client, calls, grp("Cfam", "Ueditor"), "@媽媽 低庫存", mention=other) is None


async def test_sender_must_be_linked_member(client, family):
    calls, session = family["calls"], family["session"]
    # 未綁定個人 LINE
    assert await _ask(client, calls, grp("Cfam", "Unobody"), "/低庫存") == line_webhook_service.NEED_LINK_TEXT
    # 訊息沒有 userId
    assert await _ask(client, calls, grp("Cfam"), "/低庫存") == line_webhook_service.NEED_LINK_TEXT
    # 已綁定 IMS 帳號但不是這個家庭群組的成員（例如被加入 LINE 群組的親友）
    assert await _ask(client, calls, grp("Cfam", "Uoutsider"), "/查 鮮奶") == line_webhook_service.NOT_MEMBER_TEXT
    # 手動貼上（未驗證）的 LINE ID 不算數
    pasted, _ = await register(client, "cmd_pasted")
    await add_member(client, family["owner"], family["group_id"], "cmd_pasted", "viewer")
    await client.put("/api/channels/line", headers=pasted, json={"line_user_id": "Upasted"})
    assert await _ask(client, calls, grp("Cfam", "Upasted"), "/低庫存") == line_webhook_service.NEED_LINK_TEXT
    # 唯讀成員（viewer）可以查
    await link_via_code(client, pasted, "Upasted")
    assert "鮮奶" in await _ask(client, calls, grp("Cfam", "Upasted"), "/低庫存")
    # 成員資格到期後不能查
    await session.execute(
        update(GroupMember).where(GroupMember.user_id == UUID(family["editor_id"]))
        .values(expires_at=_utcnow() - timedelta(minutes=1))
    )
    await session.commit()
    assert await _ask(client, calls, grp("Cfam", "Ueditor"), "/低庫存") == line_webhook_service.NOT_MEMBER_TEXT
    # 被移出家庭群組後不能查
    await client.delete(
        f"/api/groups/{family['group_id']}/members/{family['editor_id']}", headers=family["owner"],
    )
    assert await _ask(client, calls, grp("Cfam", "Ueditor"), "/低庫存") == line_webhook_service.NOT_MEMBER_TEXT


async def test_unbound_line_group_gets_no_data(client, family):
    calls = family["calls"]
    assert await _ask(client, calls, grp("Cstranger", "Uowner"), "/低庫存") == line_webhook_service.UNBOUND_TEXT
    assert await _ask(client, calls, grp("Cstranger", "Uowner"), "/說明") == line_commands.HELP_TEXT
    # 多人聊天室不支援
    room = {"type": "room", "roomId": "R1", "userId": "Uowner"}
    assert await _ask(client, calls, room, "/低庫存") == line_webhook_service.ROOM_TEXT
    assert await _ask(client, calls, room, "低庫存") is None


async def test_results_are_capped(client, family):
    session, calls = family["session"], family["calls"]
    owner = await session.scalar(select(Item.owner_id).where(Item.name == "鮮奶"))
    session.add_all([
        Item(owner_id=owner, household_id=UUID(family["group_id"]), name=f"罐頭{number:02d}", quantity=0, min_quantity=1)
        for number in range(25)
    ])
    await session.commit()
    reply = await _ask(client, calls, grp("Cfam", "Uowner"), "/查 罐頭")
    lines = reply.splitlines()
    assert lines[0] == "【林家】「罐頭」（25）"
    assert len(lines) == 1 + line_commands.MAX_LINES + 1
    assert lines[-1] == "…另有 15 項，請到 IMS 查看"
    low = await _ask(client, calls, grp("Cfam", "Uowner"), "/低庫存")
    assert low.splitlines()[0] == "【林家】低庫存（26）" and len(low.splitlines()) == 12
    assert len(reply) < 2000
    # 關鍵字過長會被截斷，不會造成錯誤
    assert await _ask(client, calls, grp("Cfam", "Uowner"), "/查 " + "很" * 500) is not None


async def test_direct_chat_uses_personal_visibility(client, family):
    calls = family["calls"]
    # 一對一聊天只有本人看得到：範圍＝本人可見（自己的私人物品＋所屬家庭共享）
    reply = await _ask(client, calls, dm("Uowner"), "查 乳")
    assert "私人保久乳" in reply and "王家" not in reply
    assert "日記" not in await _ask(client, calls, dm("Uowner"), "低庫存")
    assert "私人禮物" in await _ask(client, calls, dm("Uowner"), "採買")
    # 外人看不到林家的東西
    reply = await _ask(client, calls, dm("Uoutsider"), "查 鮮奶")
    assert "王家鮮奶" in reply and "・鮮奶" not in reply
    # 未綁定
    assert await _ask(client, calls, dm("Unobody"), "低庫存") == line_webhook_service.NEED_LINK_DM_TEXT
    assert await _ask(client, calls, dm("Unobody"), "嗨") == line_commands.HELP_TEXT
