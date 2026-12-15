from __future__ import annotations

import pytest
from fastapi import HTTPException

from app.auth.password import hash_password
from app.models.item import Item
from app.models.user import User
from app.repositories import groups_repository
from app.services.household_service import get_item, group_ids


@pytest.fixture
async def three_users(db_session):
    users = [
        User(email=f"{name}@t.io", username=f"{name}_user", password_hash=hash_password("secret1234"))
        for name in ("alice", "bob", "carol")
    ]
    db_session.add_all(users)
    await db_session.flush()
    return users


async def test_household_read_and_write_roles(db_session, three_users):
    owner, editor, viewer = three_users
    group = await groups_repository.create(db_session, owner_id=owner.id, name="Family")
    await groups_repository.add_member(db_session, group.id, editor.id, role="editor")
    await groups_repository.add_member(db_session, group.id, viewer.id, role="viewer")
    assert await group_ids(db_session, owner.id, write=True) == {group.id}
    assert await group_ids(db_session, editor.id, write=True) == {group.id}
    assert await group_ids(db_session, viewer.id, write=True) == set()

    shared = Item(name="Shared", owner_id=owner.id, household_id=group.id)
    private = Item(name="Private", owner_id=owner.id)
    db_session.add_all([shared, private])
    await db_session.flush()
    assert (await get_item(db_session, editor.id, shared.id, write=True)).id == shared.id
    assert (await get_item(db_session, viewer.id, shared.id)).id == shared.id
    for user_id, item_id, write in [
        (viewer.id, shared.id, True),
        (viewer.id, private.id, False),
        (editor.id, private.id, False),
    ]:
        with pytest.raises(HTTPException) as error:
            await get_item(db_session, user_id, item_id, write=write)
        assert error.value.status_code == 404


async def test_membership_does_not_span_households(db_session, three_users):
    alice, bob, carol = three_users
    first = await groups_repository.create(db_session, owner_id=alice.id, name="First")
    second = await groups_repository.create(db_session, owner_id=bob.id, name="Second")
    await groups_repository.add_member(db_session, first.id, bob.id)
    await groups_repository.add_member(db_session, second.id, carol.id)
    assert await group_ids(db_session, bob.id) == {first.id, second.id}
    assert await group_ids(db_session, carol.id) == {second.id}
    item = Item(name="Shared only with first household", owner_id=alice.id, household_id=first.id)
    db_session.add(item)
    await db_session.flush()
    with pytest.raises(HTTPException) as error:
        await get_item(db_session, carol.id, item.id)
    assert error.value.status_code == 404
