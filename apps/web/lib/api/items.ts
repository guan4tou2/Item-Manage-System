import type { paths } from "@ims/api-types"
import { apiFetch } from "./client"

type ItemRead = paths["/api/items/{item_id}"]["get"]["responses"]["200"]["content"]["application/json"]
type ItemListResponse = paths["/api/items"]["get"]["responses"]["200"]["content"]["application/json"]
type ItemCreate = paths["/api/items"]["post"]["requestBody"]["content"]["application/json"]
type ItemUpdate = paths["/api/items/{item_id}"]["patch"]["requestBody"]["content"]["application/json"]
type ItemBulkUpdate = paths["/api/items/bulk"]["patch"]["requestBody"]["content"]["application/json"]
type ItemBulkDelete = paths["/api/items/bulk-delete"]["post"]["requestBody"]["content"]["application/json"]
type QuantityLogRead = paths["/api/items/{item_id}/quantity-logs"]["get"]["responses"]["200"]["content"]["application/json"][number]
type ItemBulkResult = paths["/api/items/bulk"]["patch"]["responses"]["200"]["content"]["application/json"]

export type {
  ItemRead,
  ItemListResponse,
  ItemCreate,
  ItemUpdate,
  ItemBulkUpdate,
  ItemBulkDelete,
  ItemBulkResult,
  QuantityLogRead,
}

export interface ItemFilters {
  q?: string
  categoryId?: number
  warehouseId?: number
  locationId?: number
  /** 位置篩選範圍：預設 `subtree`（含子孫）；`exact`＝僅此層（「僅此層」toggle）。 */
  locationScope?: "subtree" | "exact"
  tagIds?: number[]
  favorite?: boolean
  expiry?: "expired" | "expiring_soon"
  /** Phase 34：借出狀態（`borrowed` 未歸還／`overdue` 逾期未還）。 */
  loan?: "borrowed" | "overdue"
  /** Phase 34：數量區間（含邊界）。 */
  minQuantity?: number
  maxQuantity?: number
  /** 只看低庫存（與儀表板同定義）；`false` 是只看不低的。 */
  lowStock?: boolean
  /** 還沒選位置的物品。 */
  unplaced?: boolean
  /** 只要這幾件（最多 100 件）；看不到或已刪除的不會回來。 */
  ids?: string[]
  sort?: "expiry_asc" | "name_asc" | "created_desc" | "quantity_asc" | "quantity_desc"
  ownerScope?: NonNullable<paths["/api/items"]["get"]["parameters"]["query"]>["owner_scope"]
  householdId?: string
  page?: number
  perPage?: number
}

function buildQuery(filters: ItemFilters): string {
  const params = new URLSearchParams()
  if (filters.q) params.set("q", filters.q)
  if (filters.categoryId != null) params.set("category_id", String(filters.categoryId))
  if (filters.warehouseId != null) params.set("warehouse_id", String(filters.warehouseId))
  if (filters.locationId != null) params.set("location_id", String(filters.locationId))
  if (filters.locationId != null && filters.locationScope === "exact") {
    params.set("location_scope", "exact")
  }
  if (filters.tagIds && filters.tagIds.length > 0) {
    for (const id of filters.tagIds) params.append("tag_ids", String(id))
  }
  if (filters.favorite != null) params.set("favorite", String(filters.favorite))
  if (filters.expiry) params.set("expiry", filters.expiry)
  if (filters.loan) params.set("loan", filters.loan)
  if (filters.minQuantity != null) params.set("min_quantity", String(filters.minQuantity))
  if (filters.maxQuantity != null) params.set("max_quantity", String(filters.maxQuantity))
  if (filters.lowStock != null) params.set("low_stock", String(filters.lowStock))
  if (filters.unplaced != null) params.set("unplaced", String(filters.unplaced))
  for (const id of filters.ids ?? []) params.append("ids", id)
  if (filters.sort) params.set("sort", filters.sort)
  if (filters.householdId) params.set("household_id", filters.householdId)
  if (filters.ownerScope) params.set("owner_scope", filters.ownerScope)
  if (filters.page != null) params.set("page", String(filters.page))
  if (filters.perPage != null) params.set("per_page", String(filters.perPage))
  const s = params.toString()
  return s ? `?${s}` : ""
}

export async function listItems(filters: ItemFilters, accessToken: string | null): Promise<ItemListResponse> {
  const res = await apiFetch(`/items${buildQuery(filters)}`, { accessToken })
  return (await res.json()) as ItemListResponse
}

export async function listDeletedItems(page: number, accessToken: string | null): Promise<ItemListResponse> {
  const res = await apiFetch(`/items/trash?page=${page}`, { accessToken })
  return res.json()
}

export async function restoreItem(id: string, accessToken: string | null): Promise<void> {
  await apiFetch(`/items/${id}/restore`, { method: "POST", accessToken })
}

/** 永久刪除：只有擁有者，而且物品必須已經在垃圾桶裡；刪除後無法復原。 */
export async function purgeItem(id: string, accessToken: string | null): Promise<void> {
  await apiFetch(`/items/${id}/permanent`, { method: "DELETE", accessToken })
}

/** 單一物品的數量紀錄（新到舊）：誰、加減多少、原因代碼。家庭成員可讀。 */
export async function listQuantityLogs(id: string, accessToken: string | null): Promise<QuantityLogRead[]> {
  const res = await apiFetch(`/items/${id}/quantity-logs`, { accessToken })
  return (await res.json()) as QuantityLogRead[]
}

export async function getItem(id: string, accessToken: string | null): Promise<ItemRead> {
  const res = await apiFetch(`/items/${id}`, { accessToken })
  return (await res.json()) as ItemRead
}

export async function createItem(body: ItemCreate, accessToken: string | null, idempotencyKey?: string): Promise<ItemRead> {
  const res = await apiFetch("/items", {
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    method: "POST", body: JSON.stringify(body), accessToken,
  })
  return (await res.json()) as ItemRead
}

export async function updateItem(id: string, body: ItemUpdate, accessToken: string | null, ifMatch?: string): Promise<ItemRead> {
  const res = await apiFetch(`/items/${id}`, {
    method: "PATCH", body: JSON.stringify(body), accessToken,
    headers: ifMatch ? { "If-Match": ifMatch } : undefined,
  })
  return (await res.json()) as ItemRead
}

export async function bulkUpdateItems(
  body: ItemBulkUpdate,
  accessToken: string | null,
): Promise<ItemBulkResult> {
  const res = await apiFetch("/items/bulk", {
    method: "PATCH", body: JSON.stringify(body), accessToken,
  })
  return (await res.json()) as ItemBulkResult
}

export async function bulkDeleteItems(
  body: ItemBulkDelete,
  accessToken: string | null,
): Promise<ItemBulkResult> {
  const res = await apiFetch("/items/bulk-delete", {
    method: "POST", body: JSON.stringify(body), accessToken,
  })
  return (await res.json()) as ItemBulkResult
}

export async function deleteItem(id: string, accessToken: string | null, ifMatch?: string): Promise<void> {
  await apiFetch(`/items/${id}`, { method: "DELETE", accessToken, headers: ifMatch ? { "If-Match": ifMatch } : undefined })
}
