from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.handoff import HandoffChange, HandoffCreate, HandoffItemRead, HandoffOverview, HandoffRead
from app.services import handoff_service

router = APIRouter(prefix="/api/handoff", tags=["handoff"])
Db = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.get("")
async def handoff_overview(session: Db, user: Actor) -> HandoffOverview:
    return await handoff_service.overview(session, user.id)


@router.get("/items/{item_id}")
async def item_handoff(item_id: UUID, session: Db, user: Actor) -> HandoffItemRead:
    return await handoff_service.item_overview(session, user.id, item_id)


@router.post("/items/{item_id}", status_code=201)
async def create_handoff(item_id: UUID, body: HandoffCreate, session: Db, user: Actor) -> HandoffRead:
    return await handoff_service.create(session, user.id, item_id, body)


@router.patch("/items/{item_id}/{handoff_id}")
async def change_handoff(
    item_id: UUID, handoff_id: UUID, body: HandoffChange, session: Db, user: Actor,
) -> HandoffRead:
    return await handoff_service.change(session, user.id, item_id, handoff_id, body)
