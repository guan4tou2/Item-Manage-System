from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.group import Group
from app.models.image import Image
from app.models.user import User
from app.repositories import categories_repository, items_repository, locations_repository, tags_repository
from app.schemas.share_preview import SharedItemPreview, SharePreviewRead, SharePreviewRequest
from app.services import barcode_service, household_service, images_service, items_service

router = APIRouter(prefix="/api/share-preview", tags=["share-preview"], route_class=WriterGuardRoute)
Actor = Annotated[User, Depends(get_current_user)]
Db = Annotated[AsyncSession, Depends(get_db)]


@router.post("")
async def preview_share(body: SharePreviewRequest, session: Db, user: Actor, response: Response) -> SharePreviewRead:
    response.headers["Cache-Control"] = "private, no-store"
    await items_service._validate_household(session, user.id, body.household_id)
    group = await session.get(Group, body.household_id)
    if group is None:
        raise HTTPException(404, "household not found")

    items = []
    if draft := body.draft:
        await items_service._validate_refs(session, user.id, draft.category_id, draft.location_id)
        await items_service._validate_warehouse(session, user.id, draft.warehouse_id)
        await images_service.claim(session, user.id, draft.image_id)
        category = await categories_repository.get_visible(session, user.id, draft.category_id) if draft.category_id is not None else None
        location = None
        if draft.location_id is not None:
            locations = await locations_repository.fetch_all(session, user.id)
            location = locations_repository.path_for(locations, draft.location_id)
        cost, notes = household_service.visible_cost_and_notes(
            draft.cost, draft.notes, hide_cost=draft.hide_cost, hide_notes=draft.hide_notes,
        )
        tags = list(dict.fromkeys(filter(None, map(tags_repository.normalize, draft.tag_names))))
        items.append(SharedItemPreview(
            id=None, updated_at=None, owner_username=user.username, name=draft.name,
            description=draft.description, barcode=barcode_service.canonicalize(draft.barcode) or None,
            quantity=draft.quantity, unit=draft.unit, category=category.name if category else None,
            location=location, tags=tags, image_id=draft.image_id, cost=cost, notes=notes,
            hide_cost=draft.hide_cost, hide_notes=draft.hide_notes,
        ))
    else:
        owned_ids = list(dict.fromkeys(body.item_ids))
        rows = await items_repository.get_owned_many(session, user.id, owned_ids)
        if len(rows) != len(owned_ids):
            raise HTTPException(404, "item not found")
        by_id = {row.id: row for row in rows}
        paths = await items_service.paths_for_items(session, rows)
        images = {row.image_id for row in rows if row.image_id}
        owned_images = set(await session.scalars(select(Image.id).where(
            Image.owner_id == user.id, Image.id.in_(images),
        ))) if images else set()
        for item_id in owned_ids:
            row = by_id[item_id]
            hide_cost = body.hide_cost if body.hide_cost is not None else row.hide_cost
            hide_notes = body.hide_notes if body.hide_notes is not None else row.hide_notes
            cost, notes = household_service.visible_cost_and_notes(
                row.cost, row.notes, hide_cost=hide_cost, hide_notes=hide_notes,
            )
            items.append(SharedItemPreview(
                id=row.id, updated_at=items_service._as_utc(row.updated_at), owner_username=user.username,
                name=row.name, description=row.description, barcode=row.barcode, quantity=row.quantity,
                unit=row.unit, location=paths.get(row.location_id), tags=[tag.name for tag in row.tags],
                category=row.category.name if row.category else None, image_id=row.image_id if row.image_id in owned_images else None,
                cost=cost, notes=notes, hide_cost=hide_cost, hide_notes=hide_notes,
            ))
    return SharePreviewRead(household_name=group.name, items=items)
