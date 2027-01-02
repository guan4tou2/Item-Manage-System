"""N-01：匯回自己的匯出檔不重複建立物品；`dry_run` 預覽與實際匯入的數字一致，而且不寫入任何資料。"""
import csv
import io
from uuid import UUID, uuid4

from sqlalchemy import func, select, update

from app.db.base import Base
from app.models.item import Item
from app.services import csv_service
from tests.test_household_access import _user

EXPORT = "/api/items/export.csv"
IMPORT = "/api/items/bulk-import"


async def _import(client, headers, payload, **params):
    data = payload if isinstance(payload, bytes) else payload.encode("utf-8")
    response = await client.post(
        IMPORT, headers=headers, params=params, files={"file": ("items.csv", data, "text/csv")},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def _table_counts(session):
    counts = {}
    for table in Base.metadata.sorted_tables:
        counts[table.name] = await session.scalar(select(func.count()).select_from(table))
    await session.rollback()
    return counts


async def _family(client, prefix):
    owner, _ = await _user(client, f"{prefix}_owner")
    member, _ = await _user(client, f"{prefix}_member")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    added = await client.post(
        f"/api/groups/{group}/members", headers=owner,
        json={"username": f"{prefix}_member", "role": "editor"},
    )
    assert added.status_code == 201, added.text
    return owner, member, group


async def _item(client, headers, name, **extra):
    response = await client.post("/api/items", headers=headers, json={"name": name, **extra})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _codes(summary):
    return [(row["row"], row["code"], row["name"]) for row in summary["skipped_rows"]]


async def test_reimporting_own_export_creates_nothing(client, db_session):
    user, _ = await _user(client, "n01_own")
    await _item(client, user, "鮮奶", quantity=2, tag_names=["早餐"])
    await _item(client, user, "=SUM(米)")
    trashed = await _item(client, user, "舊電扇")
    legacy = await _item(client, user, "沒有名字")
    for lang in ("en", "zh-TW"):
        exported = (await client.get(EXPORT, headers=user, params={"lang": lang})).content
        assert (await _import(client, user, exported))["created_count"] == 0

    exported = (await client.get(EXPORT, headers=user)).content
    # 匯出之後移到回收站的物品仍算已存在；舊資料的空白名稱也不變成錯誤列。
    assert (await client.delete(f"/api/items/{trashed}", headers=user)).status_code == 204
    await db_session.execute(update(Item).where(Item.id == UUID(legacy)).values(name=""))
    await db_session.commit()
    exported = exported.replace("沒有名字".encode(), b"")
    before = await _table_counts(db_session)
    summary = await _import(client, user, exported)
    assert (summary["created_count"], summary["would_create"], summary["total_rows"]) == (0, 0, 4)
    assert summary["errors"] == [] and summary["skipped_existing"] == 4
    assert _codes(summary) == [
        (2, "already_exists", "鮮奶"), (3, "already_exists", "=SUM(米)"),
        (4, "already_exists", "舊電扇"), (5, "already_exists", ""),
    ]
    assert await _table_counts(db_session) == before


async def test_family_rows_are_not_copied_into_the_importers_account(client):
    owner, member, group = await _family(client, "n01_fam")
    await _item(client, owner, "電視")
    await _item(client, member, "妹妹的書", household_id=group)
    exported = (await client.get(EXPORT, headers=owner, params={"scope": "visible"})).content
    summary = await _import(client, owner, exported)
    assert summary["created_count"] == 0 and summary["skipped_existing"] == 2
    assert {row["name"]: row["code"] for row in summary["skipped_rows"]} == {
        "電視": "already_exists", "妹妹的書": "not_yours",
    }
    assert (await client.get("/api/items", headers=owner)).json()["total"] == 2


async def test_dry_run_matches_the_real_run_and_writes_nothing(client, db_session):
    owner, member, group = await _family(client, "n01_dry")
    mine = await _item(client, owner, "鮮奶")
    theirs = await _item(client, member, "遙控車", household_id=group)
    payload = "\n".join([
        "id,name,quantity,category_name,location_path,tag_names,warehouse_name,expiry_date,owner",
        f"{mine},鮮奶,1,,,,,,n01_dry_owner",
        f"{theirs},遙控車,1,,,,,,n01_dry_member",
        f"{uuid4()},別人家的,1,,,,,,somebody_else",
        ",新書架,1,傢俱,書房 / 牆邊,木頭|大型,地下室,2030-01-31,",
        ",壞的,abc,,,,,,",
        ",新檯燈,2,燈具,書房,,,,",
    ]) + "\n"
    before = await _table_counts(db_session)
    preview = await _import(client, owner, payload, dry_run="true")
    assert await _table_counts(db_session) == before
    assert preview == {
        "created_count": 0, "would_create": 2, "total_rows": 6, "skipped_existing": 3,
        "errors": [{
            "row": 6, "reason": "quantity must be a whole number", "field": "quantity",
            "code": "invalid_integer", "value": "abc",
        }],
        "skipped_rows": [
            {"row": 2, "code": "already_exists", "name": "鮮奶"},
            {"row": 3, "code": "not_yours", "name": "遙控車"},
            {"row": 4, "code": "not_yours", "name": "別人家的"},
        ],
    }
    real = await _import(client, owner, payload)
    assert real == {**preview, "created_count": 2}
    after = await _table_counts(db_session)
    grown = {name: after[name] - before[name] for name in after if after[name] != before[name]}
    assert grown == {"items": 2, "categories": 2, "locations": 2, "tags": 2, "item_tags": 2,
                     "warehouses": 1, "item_batches": 1}


async def test_an_id_the_caller_cannot_see_is_just_a_new_row(client):
    """不能拿編號探測別人有沒有這件物品：看不到的與不存在的回應相同，也不沿用那個編號。"""
    owner, member, group = await _family(client, "n01_oracle")
    private = await _item(client, member, "私人日記", household_id=None)
    shared_trash = await _item(client, member, "丟掉的", household_id=group)
    assert (await client.delete(f"/api/items/{shared_trash}", headers=member)).status_code == 204
    missing = str(uuid4())
    for dry_run in ("true", "false"):
        answers = []
        for item_id in (private, shared_trash, missing):
            answers.append(await _import(client, owner, f"id,name\n{item_id},某物\n", dry_run=dry_run))
        assert answers[0] == answers[1] == answers[2]
        assert answers[0]["would_create"] == 1 and answers[0]["skipped_existing"] == 0
    rows = (await client.get("/api/items", headers=owner)).json()["items"]
    assert len(rows) == 3 and not {row["id"] for row in rows} & {private, shared_trash, missing}
    assert (await client.get(f"/api/items/{private}", headers=member)).json()["name"] == "私人日記"


async def test_rows_without_an_export_id_are_new_items(client):
    user, _ = await _user(client, "n01_new")
    payload = "編號,名稱,擁有者\n,米,爸爸\n1,油,爸爸\n2,鹽,\n"
    summary = await _import(client, user, payload)
    assert (summary["created_count"], summary["would_create"], summary["skipped_existing"]) == (3, 3, 0)


async def test_skipped_rows_are_capped_but_counted(client, monkeypatch):
    monkeypatch.setattr(csv_service, "MAX_IMPORT_ROWS", 60)
    monkeypatch.setattr(csv_service, "IMPORT_BATCH_ROWS", 7)
    user, _ = await _user(client, "n01_cap")
    created = await _import(client, user, "name\n" + "".join(f"物品{i}\n" for i in range(55)))
    assert created["created_count"] == 55
    exported = (await client.get(EXPORT, headers=user)).content
    assert len(list(csv.reader(io.StringIO(exported.decode("utf-8-sig"))))) == 56
    summary = await _import(client, user, exported, dry_run="true")
    assert summary["skipped_existing"] == 55 and len(summary["skipped_rows"]) == 50
    too_many = await _import(client, user, "name\n" + "x\n" * 61, dry_run="true")
    assert [error["code"] for error in too_many["errors"]] == ["too_many_rows"]
    assert too_many["would_create"] == 0 and too_many["skipped_rows"] == []
