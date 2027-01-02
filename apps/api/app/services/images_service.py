from __future__ import annotations

import uuid as uuidlib
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException, UploadFile
from sqlalchemy import delete as sa_delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import Base
from app.models.image import Image
from app.models.item import Item
from app.models.location import Location
from app.models.voucher import Voucher
from app.services.household_service import group_ids, visible_item, visible_taxonomy


_ALLOWED_MIME = {"image/jpeg", "image/png", "image/webp", "image/gif"}
_EXT_BY_MIME = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}


def _unsupported(mime: str, *, document: bool) -> HTTPException:
    allowed = sorted(_ALLOWED_MIME | ({"application/pdf"} if document else set()))
    return HTTPException(status_code=415, detail={
        "code": "unsupported_media_type", "received": mime, "allowed": allowed,
    })


def _too_large(limit: int) -> HTTPException:
    # 介面用 max_bytes 說「超過 10 MB」；數字來自設定，不寫死在前端。
    return HTTPException(status_code=413, detail={"code": "file_too_large", "max_bytes": limit})


async def upload(session: AsyncSession, owner_id: UUID, upload_file: UploadFile, *, document: bool = False) -> Image:
    settings = get_settings()
    mime = (upload_file.content_type or "").lower()
    pdf = document and mime == "application/pdf"
    if not pdf and mime not in _ALLOWED_MIME:
        raise _unsupported(mime, document=document)
    if upload_file.size is not None and upload_file.size > settings.max_image_bytes:
        raise _too_large(settings.max_image_bytes)  # 已知大小就不必先整個讀進記憶體

    data = await upload_file.read()
    if pdf and not data.startswith(b"%PDF-"):
        raise _unsupported(mime, document=document)
    if len(data) == 0:
        raise HTTPException(status_code=400, detail={"code": "empty_file"})
    if len(data) > settings.max_image_bytes:
        raise _too_large(settings.max_image_bytes)

    owner_dir = Path(settings.media_dir) / str(owner_id)
    owner_dir.mkdir(parents=True, exist_ok=True)
    img_id = uuidlib.uuid4()
    ext = ".pdf" if pdf else _EXT_BY_MIME.get(mime, "")
    storage_path = owner_dir / f"{img_id}{ext}"
    storage_path.write_bytes(data)

    image = Image(
        id=img_id,
        owner_id=owner_id,
        filename=upload_file.filename or f"upload{ext}",
        mime_type=mime,
        size_bytes=len(data),
        storage_path=str(storage_path),
    )
    session.add(image)
    await session.commit()
    await session.refresh(image)
    return image


async def get_visible(
    session: AsyncSession, viewer_id: UUID, image_id: UUID
) -> Image | None:
    image = await session.get(Image, image_id)
    if image is None:
        return None
    if image.owner_id == viewer_id:
        return image
    shared = await session.scalar(select(Item.id).where(
        Item.owner_id == image.owner_id, Item.image_id == image_id,
        Item.is_deleted.is_(False), visible_item(viewer_id),
    ).limit(1))
    if shared is not None:
        return image
    if await session.scalar(select(Voucher.id).where(
        Voucher.owner_id == image.owner_id, Voucher.image_id == image_id, visible_taxonomy(Voucher, viewer_id),
    ).limit(1)) is not None:
        return image
    # 家庭共用位置的平面圖：看得到位置的人也看得到圖。
    # 圖可能是家裡的編輯者替別人建立的位置上傳的，所以上傳者是同一個家庭的成員也算。
    uploader_groups = await group_ids(session, image.owner_id)
    plan = await session.scalar(select(Location.id).where(
        Location.floor_plan_image_id == image_id,
        or_(Location.owner_id == image.owner_id, Location.household_id.in_(uploader_groups)),
        visible_taxonomy(Location, viewer_id),
    ).limit(1))
    return image if plan is not None else None


async def is_used(session: AsyncSession, image_id: UUID) -> bool:
    """有沒有任何資料（物品、位置平面圖、附件…）用到這張照片：查所有指向 `images.id` 的外鍵。"""
    for table in Base.metadata.tables.values():
        for column in table.columns:
            if any(key.column is Image.__table__.c.id for key in column.foreign_keys) and await session.scalar(
                select(column).where(column == image_id).limit(1)
            ):
                return True
    return False


async def delete_unused(session: AsyncSession, image_id: UUID | None) -> None:
    """刪掉沒有任何資料在用的照片；票券換圖或刪除後，截圖不必留著。"""
    image = None if image_id is None else await session.get(Image, image_id)
    if image is not None and not await is_used(session, image.id):
        await delete(session, image.owner_id, image.id)


async def claim(
    session: AsyncSession, owner_id: UUID, image_id: UUID | None, *, actor_id: UUID | None = None,
) -> None:
    """確認照片可以用在 `owner_id` 的物品或票券上。家人（`actor_id`）替他換照片時，把剛上傳的那張交給擁有者：
    備份、財產清冊與權限都以「照片屬於擁有者」為準。已經用在別處的照片不能這樣轉手，
    也不能指定擁有者的其他照片——那可能是他沒有共用的。"""
    if image_id is None:
        return
    image = await session.get(Image, image_id)
    if image is None or image.owner_id != (actor_id or owner_id):
        raise HTTPException(404, "image not found")
    if image.owner_id == owner_id:
        return
    if await is_used(session, image_id):
        raise HTTPException(404, "image not found")
    image.owner_id = owner_id


async def delete(session: AsyncSession, owner_id: UUID, image_id: UUID) -> bool:
    image = await session.get(Image, image_id)
    if image is None or image.owner_id != owner_id:
        return False
    try:
        Path(image.storage_path).unlink(missing_ok=True)
    except OSError:
        pass
    await session.execute(sa_delete(Image).where(Image.id == image_id))
    await session.commit()
    return True
