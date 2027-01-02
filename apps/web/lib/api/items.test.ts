import { afterEach, describe, expect, it, vi } from "vitest"

import { filtersFromSearchParams } from "../items/filters"
import { bulkDeleteItems, bulkUpdateItems, listItems } from "./items"

const originalFetch = global.fetch

function mockJson(body: unknown, status = 200) {
  global.fetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  )
}

describe("items api client", () => {
  afterEach(() => {
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it("bulk updates items with the expected payload", async () => {
    mockJson({ updated: 2, deleted: 0 })

    const result = await bulkUpdateItems(
      {
        item_ids: ["item-1", "item-2"],
        location_id: 3,
        tag_names: ["packed"],
        tag_mode: "replace",
      },
      "jwt",
    )

    expect(result.updated).toBe(2)
    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/items/bulk",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          item_ids: ["item-1", "item-2"],
          location_id: 3,
          tag_names: ["packed"],
          tag_mode: "replace",
        }),
        credentials: "include",
      }),
    )
  })

  it("bulk deletes items with the expected payload", async () => {
    mockJson({ updated: 0, deleted: 2 })

    const result = await bulkDeleteItems({ item_ids: ["item-1", "item-2"] }, "jwt")

    expect(result.deleted).toBe(2)
    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/items/bulk-delete",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ item_ids: ["item-1", "item-2"] }),
        credentials: "include",
      }),
    )
  })

  it("serializes expiry and sort filters", async () => {
    mockJson({ items: [], total: 0, page: 1, per_page: 20 })

    await listItems({ expiry: "expiring_soon", sort: "expiry_asc" }, "jwt")

    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/items?expiry=expiring_soon&sort=expiry_asc",
      expect.objectContaining({ credentials: "include" }),
    )
  })

  it("serializes the low-stock filter and quantity sort", async () => {
    mockJson({ items: [], total: 0, page: 1, per_page: 20 })

    await listItems({ lowStock: true, sort: "quantity_asc" }, "jwt")

    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/items?low_stock=true&sort=quantity_asc",
      expect.objectContaining({ credentials: "include" }),
    )
  })

  it("sends the authenticated owner scope for stocktake item searches", async () => {
    mockJson({ items: [], total: 0, page: 2, per_page: 25 })

    await listItems({ q: "Cables", ownerScope: "mine", page: 2, perPage: 25 }, "jwt")

    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/items?q=Cables&owner_scope=mine&page=2&per_page=25",
      expect.objectContaining({ credentials: "include" }),
    )
  })

  it.each(["true", "false"])("sends the favorite=%s list filter to the API", async (value) => {
    mockJson({ items: [], total: 0, page: 1, per_page: 20 })

    await listItems(filtersFromSearchParams(new URLSearchParams({ favorite: value })), "jwt")

    expect(global.fetch).toHaveBeenLastCalledWith(
      `/api/items?favorite=${value}`,
      expect.objectContaining({ credentials: "include" }),
    )
  })
})
