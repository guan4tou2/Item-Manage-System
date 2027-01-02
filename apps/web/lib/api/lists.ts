import type { paths } from "@ims/api-types"

import { apiFetch } from "./client"

export type ListKind = "travel" | "shopping" | "collection" | "generic"

export type ListSummary =
  paths["/api/lists"]["get"]["responses"]["200"]["content"]["application/json"]["items"][number]

export type ListListResponse =
  paths["/api/lists"]["get"]["responses"]["200"]["content"]["application/json"]

export type ListDetail =
  paths["/api/lists/{list_id}"]["get"]["responses"]["200"]["content"]["application/json"]

export type ListEntry = ListDetail["entries"][number]

export type ListCreateBody =
  paths["/api/lists"]["post"]["requestBody"]["content"]["application/json"]

export type ListUpdateBody =
  paths["/api/lists/{list_id}"]["patch"]["requestBody"]["content"]["application/json"]

export type EntryCreateBody =
  paths["/api/lists/{list_id}/entries"]["post"]["requestBody"]["content"]["application/json"]

export type EntryUpdateBody =
  paths["/api/lists/{list_id}/entries/{entry_id}"]["patch"]["requestBody"]["content"]["application/json"]

export interface RestockListItem {
  item_id: string
  name: string
  quantity?: number
  min_quantity?: number
  deficit: number
}

export async function listLists(
  params: { kind?: ListKind; limit?: number; offset?: number },
  accessToken: string | null,
): Promise<ListListResponse> {
  const q = new URLSearchParams()
  if (params.kind) q.set("kind", params.kind)
  if (params.limit !== undefined) q.set("limit", String(params.limit))
  if (params.offset !== undefined) q.set("offset", String(params.offset))
  const res = await apiFetch(`/lists${q.size ? `?${q}` : ""}`, { accessToken })
  return (await res.json()) as ListListResponse
}

export async function createList(
  body: ListCreateBody,
  accessToken: string | null,
): Promise<ListSummary> {
  const res = await apiFetch("/lists", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  })
  return (await res.json()) as ListSummary
}

export async function createRestockListFromLowStockItems(
  items: RestockListItem[],
  accessToken: string | null,
  options: { title?: string; description?: string | null } = {},
): Promise<ListSummary> {
  const today = new Date().toISOString().slice(0, 10)
  const list = await createList(
    {
      kind: "shopping",
      title: options.title ?? `Restock ${today}`,
      description: options.description ?? null,
    },
    accessToken,
  )

  await Promise.all(
    items.map((item) =>
      createEntry(
        list.id,
        {
          name: item.name,
          quantity: Math.max(1, item.deficit),
          link: `/items/${item.item_id}`,
          is_done: false,
        },
        accessToken,
      ),
    ),
  )

  return list
}

export async function getList(id: string, accessToken: string | null): Promise<ListDetail> {
  const res = await apiFetch(`/lists/${id}`, { accessToken })
  return (await res.json()) as ListDetail
}

/**
 * 過期分頁保護（RO-04）：帶上讀到的 `updated_at` 當 `If-Match`，伺服器上的版本不同時回
 * `412 {detail: {code: "list_modified" | "list_entry_modified", current}}`，什麼都不寫入。
 * 沒帶＝後寫入者覆蓋。用 `listConflict()` 辨識這個回應。
 */
export async function updateList(
  id: string,
  body: ListUpdateBody,
  accessToken: string | null,
  ifMatch?: string,
): Promise<ListSummary> {
  const res = await apiFetch(`/lists/${id}`, {
    method: "PATCH",
    accessToken,
    body: JSON.stringify(body),
    headers: ifMatch ? { "If-Match": ifMatch } : undefined,
  })
  return (await res.json()) as ListSummary
}

export type ListConflict =
  | { code: "list_modified"; current: ListSummary | null }
  | { code: "list_entry_modified"; current: ListEntry | null }

/** 412：別人先存了。回傳伺服器目前的內容（有給的話），不是這種錯誤時回 null。 */
export function listConflict(error: unknown): ListConflict | null {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { detail?: unknown } | null }
  const detail = body?.detail
  if (status !== 412 || !detail || typeof detail !== "object") return null
  const { code, current } = detail as { code?: unknown; current?: unknown }
  if (code !== "list_modified" && code !== "list_entry_modified") return null
  return { code, current: current && typeof current === "object" ? current : null } as ListConflict
}

export async function deleteList(id: string, accessToken: string | null): Promise<void> {
  await apiFetch(`/lists/${id}`, { method: "DELETE", accessToken })
}

export async function createEntry(
  listId: string,
  body: EntryCreateBody,
  accessToken: string | null,
): Promise<ListEntry> {
  const res = await apiFetch(`/lists/${listId}/entries`, {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  })
  return (await res.json()) as ListEntry
}

export async function updateEntry(
  listId: string,
  entryId: string,
  body: EntryUpdateBody,
  accessToken: string | null,
  ifMatch?: string,
): Promise<ListEntry> {
  const res = await apiFetch(`/lists/${listId}/entries/${entryId}`, {
    method: "PATCH",
    accessToken,
    body: JSON.stringify(body),
    headers: ifMatch ? { "If-Match": ifMatch } : undefined,
  })
  return (await res.json()) as ListEntry
}

export async function toggleEntry(
  listId: string,
  entryId: string,
  accessToken: string | null,
): Promise<ListEntry> {
  const res = await apiFetch(`/lists/${listId}/entries/${entryId}/toggle`, {
    method: "POST",
    accessToken,
  })
  return (await res.json()) as ListEntry
}

export async function deleteEntry(
  listId: string,
  entryId: string,
  accessToken: string | null,
): Promise<void> {
  await apiFetch(`/lists/${listId}/entries/${entryId}`, {
    method: "DELETE",
    accessToken,
  })
}

export async function reorderEntries(
  listId: string,
  entryIds: string[],
  accessToken: string | null,
): Promise<void> {
  await apiFetch(`/lists/${listId}/entries/reorder`, {
    method: "POST",
    accessToken,
    body: JSON.stringify({ entry_ids: entryIds }),
  })
}
