from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.user import User
from app.schemas.voucher import (
    VoucherCreate, VoucherImage, VoucherImageCodes, VoucherRead, VoucherUpdate, VoucherUse,
)
from app.services import vouchers_service as svc

router = APIRouter(route_class=WriterGuardRoute, prefix="/api/vouchers", tags=["vouchers"])


@router.get("", response_model=list[VoucherRead])
async def list_vouchers(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> list[VoucherRead]:
    """自己的與家人共用的票券；可以用的在前，快到期的最前面。"""
    return await svc.list_vouchers(session, user.id)


@router.post("", response_model=VoucherRead, status_code=status.HTTP_201_CREATED)
async def create_voucher(
    body: VoucherCreate, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> VoucherRead:
    return await svc.create(session, user.id, body)


@router.post("/read-image", response_model=VoucherImageCodes)
async def read_image(
    body: VoucherImage, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> VoucherImageCodes:
    """讀出截圖或照片上的所有條碼；在這台伺服器上讀，圖片不會送到別的服務。"""
    return VoucherImageCodes(codes=await svc.read_image(session, user.id, body.image_id))


@router.get("/{voucher_id}", response_model=VoucherRead)
async def get_voucher(
    voucher_id: UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> VoucherRead:
    return await svc.get(session, user.id, voucher_id)


@router.patch("/{voucher_id}", response_model=VoucherRead)
async def update_voucher(
    voucher_id: UUID, body: VoucherUpdate,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> VoucherRead:
    return await svc.edit(session, user.id, voucher_id, body)


@router.delete("/{voucher_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
async def delete_voucher(
    voucher_id: UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> Response:
    await svc.remove(session, user.id, voucher_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{voucher_id}/use", response_model=VoucherRead)
async def use_voucher(
    voucher_id: UUID, body: VoucherUse,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> VoucherRead:
    """標示用了一次。家人剛用過時回 409 `voucher_changed`，附上是誰、什麼時候。"""
    return await svc.change_uses(session, user.id, voucher_id, seen=body.uses_count, step=1)


@router.post("/{voucher_id}/unuse", response_model=VoucherRead)
async def unuse_voucher(
    voucher_id: UUID, body: VoucherUse,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> VoucherRead:
    return await svc.change_uses(session, user.id, voucher_id, seen=body.uses_count, step=-1)
