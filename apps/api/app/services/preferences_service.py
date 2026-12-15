from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.repositories import preferences_repository
from app.schemas.preferences import PreferencesRead, PreferencesUpdate
from app.services import household_service


async def get_preferences(
    session: AsyncSession, *, user_id: UUID
) -> PreferencesRead:
    raw = await preferences_repository.get_raw_preferences(session, user_id)
    return PreferencesRead.model_validate(raw)


async def update_preferences(
    session: AsyncSession,
    *,
    user_id: UUID,
    update: PreferencesUpdate,
) -> PreferencesRead:
    current = await preferences_repository.get_raw_preferences(session, user_id)
    incoming = update.model_dump(exclude_none=True)
    if "default_household_id" in update.model_fields_set:
        house = update.default_household_id
        if house and house not in await household_service.group_ids(session, user_id, write=True):
            raise HTTPException(404, "household not found")
        incoming["default_household_id"] = str(house) if house else None
    merged = {**current, **incoming}
    saved = await preferences_repository.set_raw_preferences(
        session, user_id, merged
    )
    return PreferencesRead.model_validate(saved)
