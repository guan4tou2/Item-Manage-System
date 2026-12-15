from typing import Literal

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import require_writer
from app.db.session import get_db
from app.models.user import User
from app.schemas.welcome import DismissSummary, SetupPreview, SetupResult, SetupSelection, WelcomeVisit
from app.services import welcome_service, welcome_setup

router = APIRouter(prefix="/api/welcome", tags=["welcome"])


class ApplySetup(SetupSelection):
    confirm: Literal[True]


@router.post("/setup/preview", response_model=SetupPreview, dependencies=[Depends(require_writer)])
async def preview_setup(
    body: SetupSelection, session: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    return await welcome_setup.preview(session, user.id, body)


@router.post("/setup", response_model=SetupResult, dependencies=[Depends(require_writer)])
async def apply_setup(
    body: ApplySetup, session: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    return await welcome_setup.apply(session, user.id, body)


@router.post("/visit", response_model=WelcomeVisit)
async def visit(
    session: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    return await welcome_service.visit(session, user.id)


@router.post("/dismiss", status_code=204, response_class=Response)
async def dismiss(
    body: DismissSummary, session: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    await welcome_service.dismiss(session, user.id, body.until)
    return Response(status_code=204)
