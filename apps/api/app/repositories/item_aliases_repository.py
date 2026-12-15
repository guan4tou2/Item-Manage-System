from unicodedata import normalize

from sqlalchemy import false, or_, select
from sqlalchemy.orm import aliased

from app.models.consolidate import ItemAlias
from app.models.item import Item


def name_key(value: str) -> str:
    return normalize("NFKC", value).strip().casefold()


def alias_match(query: str):
    key = name_key(query)
    if not key:
        return false()
    source = aliased(Item)
    own = select(ItemAlias.id).where(ItemAlias.item_id == Item.id, ItemAlias.name_key.contains(key, autoescape=True))
    inherited = select(source.id).where(
        source.merged_into_id == Item.id, source.owner_id == Item.owner_id,
        source.household_id.is_not_distinct_from(Item.household_id),
        or_(
            source.name.icontains(query.strip(), autoescape=True),
            select(ItemAlias.id).where(
                ItemAlias.item_id == source.id, ItemAlias.name_key.contains(key, autoescape=True),
            ).exists(),
        ),
    )
    return or_(own.exists(), inherited.exists())
