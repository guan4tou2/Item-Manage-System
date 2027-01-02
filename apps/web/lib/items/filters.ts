import type { ItemFilters } from "@/lib/api/items"

/** Conditions other than the keyword that restrict which items can appear. */
export function hasStructuredFilters(filters: ItemFilters): boolean {
  return filters.categoryId != null || filters.locationId != null ||
    Boolean(filters.tagIds?.length) || filters.expiry != null || filters.loan != null ||
    filters.favorite != null || filters.minQuantity != null || filters.maxQuantity != null ||
    filters.lowStock != null || filters.unplaced != null
}

export function filtersFromSearchParams(params: URLSearchParams): ItemFilters {
  const f: ItemFilters = {}
  const q = params.get("q")
  if (q) f.q = q
  const cat = params.get("category")
  if (cat) {
    const n = Number(cat)
    if (!Number.isNaN(n)) f.categoryId = n
  }
  const loc = params.get("location")
  if (loc) {
    const n = Number(loc)
    if (!Number.isNaN(n)) f.locationId = n
  }
  const scope = params.get("location_scope")
  if (scope === "exact") f.locationScope = "exact"
  const tags = params.get("tags")
  if (tags) {
    f.tagIds = tags.split(",").filter(Boolean).map(Number).filter((n) => !Number.isNaN(n))
    if (f.tagIds.length === 0) delete f.tagIds
  }
  const favorite = params.get("favorite")
  if (favorite === "true" || favorite === "false") f.favorite = favorite === "true"
  const page = params.get("page")
  if (page) f.page = Math.max(1, Number(page))
  const expiry = params.get("expiry")
  if (expiry === "expired" || expiry === "expiring_soon") f.expiry = expiry
  const loan = params.get("loan")
  if (loan === "borrowed" || loan === "overdue") f.loan = loan
  const minQuantity = params.get("min_quantity")
  if (minQuantity !== null && !Number.isNaN(Number(minQuantity))) {
    f.minQuantity = Number(minQuantity)
  }
  const maxQuantity = params.get("max_quantity")
  if (maxQuantity !== null && !Number.isNaN(Number(maxQuantity))) {
    f.maxQuantity = Number(maxQuantity)
  }
  const lowStock = params.get("low_stock")
  if (lowStock === "true" || lowStock === "false") f.lowStock = lowStock === "true"
  if (params.get("unplaced") === "true") f.unplaced = true
  const ownerScope = params.get("owner_scope")
  if (ownerScope === "mine" || ownerScope === "private" || ownerScope === "household") f.ownerScope = ownerScope
  const householdId = params.get("household_id")
  if (householdId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(householdId)) f.householdId = householdId
  const sort = params.get("sort")
  if (
    sort === "expiry_asc" || sort === "name_asc" || sort === "created_desc" ||
    sort === "quantity_asc" || sort === "quantity_desc"
  ) {
    f.sort = sort
  }
  return f
}

export function filtersToSearchParams(f: ItemFilters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.q) p.set("q", f.q)
  if (f.categoryId != null) p.set("category", String(f.categoryId))
  if (f.locationId != null) p.set("location", String(f.locationId))
  if (f.locationId != null && f.locationScope === "exact") {
    p.set("location_scope", "exact")
  }
  if (f.tagIds && f.tagIds.length > 0) p.set("tags", f.tagIds.join(","))
  if (f.favorite != null) p.set("favorite", String(f.favorite))
  if (f.expiry) p.set("expiry", f.expiry)
  if (f.loan) p.set("loan", f.loan)
  if (f.minQuantity != null) p.set("min_quantity", String(f.minQuantity))
  if (f.maxQuantity != null) p.set("max_quantity", String(f.maxQuantity))
  if (f.lowStock != null) p.set("low_stock", String(f.lowStock))
  if (f.unplaced) p.set("unplaced", "true")
  if (f.ownerScope && f.ownerScope !== "visible") p.set("owner_scope", f.ownerScope)
  if (f.householdId) p.set("household_id", f.householdId)
  if (f.sort) p.set("sort", f.sort)
  if (f.page && f.page > 1) p.set("page", String(f.page))
  return p
}
