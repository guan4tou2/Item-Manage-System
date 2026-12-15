from __future__ import annotations
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.customization import ItemVersionRead, QuantityLogRead
from app.services import item_history_service
from app.services.household_service import get_item

router = APIRouter(prefix="/api/items/{item_id}", tags=["item-history"])


@router.get("/quantity-logs", response_model=list[QuantityLogRead])
async def list_quantity_logs(
    item_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    await get_item(session, user.id, item_id)
    rows = await item_history_service.list_quantity_logs(session, item_id)
    return [QuantityLogRead.model_validate(r) for r in rows]


@router.get("/versions", response_model=list[ItemVersionRead])
async def list_versions(
    item_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    item = await get_item(session, user.id, item_id)
    rows = await item_history_service.list_item_versions(session, item_id)
    versions = [ItemVersionRead.model_validate(r) for r in rows]
    if item.owner_id != user.id:
        hidden = {field for field, enabled in (("cost", item.hide_cost), ("notes", item.hide_notes)) if enabled}
        versions = [version.model_copy(update={
            "snapshot": {key: value for key, value in version.snapshot.items() if key not in hidden}
        }) for version in versions]
    return versions
