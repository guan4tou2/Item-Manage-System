"""家庭的擁有者／管理員新建的根位置、根分類預設與家庭共用；成員的預設私人。

開關：`Settings.share_new_roots_with_household`（環境變數 `SHARE_NEW_ROOTS_WITH_HOUSEHOLD`）。
"""

import pytest

from app.config import get_settings
from tests.test_household_access import _user

KINDS = ("locations", "categories")


async def _household(client, prefix):
    owner, _ = await _user(client, f"{prefix}_owner")
    people = {"owner": owner}
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    for role in ("admin", "editor", "viewer"):
        people[role], _ = await _user(client, f"{prefix}_{role}")
        added = await client.post(
            f"/api/groups/{group}/members", headers=owner, json={"username": f"{prefix}_{role}", "role": role},
        )
        assert added.status_code in (200, 201), added.text
    return people, group


@pytest.mark.parametrize("kind", KINDS)
async def test_owner_and_admin_roots_are_shared_by_default_members_stay_private(client, kind):
    people, group = await _household(client, f"dflt_{kind[:3]}")
    base = f"/api/{kind}"
    for role, expected in (("owner", group), ("admin", group), ("editor", None)):
        created = await client.post(base, headers=people[role], json={"name": f"{role} 的"})
        assert created.status_code == 201, created.text
        assert created.json()["household_id"] == expected, role
    names = {row["name"] for row in _flat((await client.get(base, headers=people["viewer"])).json())}
    assert names == {"owner 的", "admin 的"}

    # 明確選擇仍然算數：null = 私人；成員可以自己選擇共用。
    private = await client.post(base, headers=people["owner"], json={"name": "私人", "household_id": None})
    assert private.status_code == 201 and private.json()["household_id"] is None
    chosen = await client.post(base, headers=people["editor"], json={"name": "我要共用", "household_id": group})
    assert chosen.status_code == 201 and chosen.json()["household_id"] == group
    # 子節點一律跟著父節點，不受預設影響。
    child = await client.post(
        base, headers=people["owner"], json={"name": "子", "parent_id": private.json()["id"]},
    )
    assert child.status_code == 201 and child.json()["household_id"] is None


def _flat(nodes):
    out = []
    for node in nodes:
        out.append(node)
        out.extend(_flat(node.get("children") or []))
    return out


@pytest.mark.parametrize("kind", KINDS)
async def test_switch_off_keeps_everything_private(client, kind, monkeypatch):
    monkeypatch.setattr(get_settings(), "share_new_roots_with_household", False)
    people, _group = await _household(client, f"off_{kind[:3]}")
    for role in ("owner", "admin"):
        created = await client.post(f"/api/{kind}", headers=people[role], json={"name": f"{role} 的"})
        assert created.status_code == 201 and created.json()["household_id"] is None


@pytest.mark.parametrize("kind", KINDS)
async def test_no_household_or_several_households_stays_private(client, kind):
    solo, _ = await _user(client, f"solo_{kind[:3]}")
    alone = await client.post(f"/api/{kind}", headers=solo, json={"name": "一個人"})
    assert alone.status_code == 201 and alone.json()["household_id"] is None
    # 管理兩個家庭：不猜，維持私人。
    for name in ("甲", "乙"):
        assert (await client.post("/api/groups", headers=solo, json={"name": name})).status_code == 201
    both = await client.post(f"/api/{kind}", headers=solo, json={"name": "兩個家"})
    assert both.status_code == 201 and both.json()["household_id"] is None


def test_switch_defaults_on():
    assert get_settings().share_new_roots_with_household is True
