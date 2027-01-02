import { afterEach, describe, expect, it, vi } from "vitest"

import {
  DEFAULT_ASSET_EXPORT_FILTERS,
  assetExportParams,
  getAssetInventoryFile,
  getAssetInventorySummary,
  isValidMinValue,
} from "./asset-export"

const originalFetch = global.fetch

/** 以固定回應取代 fetch，並記下被呼叫的網址。 */
function mockFetch(respond: () => Response): string[] {
  const urls: string[] = []
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    urls.push(String(input))
    return respond()
  })
  return urls
}

describe("asset export api client", () => {
  afterEach(() => {
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it("sends only the filters that are set", () => {
    expect(assetExportParams(DEFAULT_ASSET_EXPORT_FILTERS).toString()).toBe("scope=mine")
    expect(
      assetExportParams({
        scope: "visible",
        locationId: 7,
        categoryId: 3,
        minValue: " 1500.50 ",
        withAssetFile: true,
      }).toString(),
    ).toBe("scope=visible&location_id=7&category_id=3&min_value=1500.50&with_asset_file=true")
    // 0 等同不篩選
    expect(
      assetExportParams({ ...DEFAULT_ASSET_EXPORT_FILTERS, minValue: "0" }).has("min_value"),
    ).toBe(false)
  })

  it("accepts blank or non-negative amounts with up to two decimals", () => {
    for (const ok of ["", "  ", "0", "1200", "1200.5", "99.99"]) {
      expect(isValidMinValue(ok), ok).toBe(true)
    }
    for (const bad of ["-1", "abc", "1,200", "1.234", "1e5", "12345678901"]) {
      expect(isValidMinValue(bad), bad).toBe(false)
    }
  })

  it("reads the summary for the current filters", async () => {
    const urls = mockFetch(
      () =>
        new Response(JSON.stringify({ item_count: 2, total_value: "4200.00", currency: "TWD" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    )

    const summary = await getAssetInventorySummary(
      { ...DEFAULT_ASSET_EXPORT_FILTERS, categoryId: 5 },
      "jwt",
    )

    expect(summary.item_count).toBe(2)
    expect(urls).toEqual(["/api/asset-inventory/summary?scope=mine&category_id=5"])
  })

  it("downloads the file with the server filename and listed counts", async () => {
    const urls = mockFetch(
      () =>
        new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="asset-inventory-20270101.pdf"',
            "x-asset-inventory-items": "1200",
            "x-asset-inventory-listed": "1000",
          },
        }),
    )

    const file = await getAssetInventoryFile("pdf", DEFAULT_ASSET_EXPORT_FILTERS, "zh-TW", "jwt")

    expect(urls).toEqual(["/api/asset-inventory/export.pdf?scope=mine&lang=zh-TW"])
    expect(file.filename).toBe("asset-inventory-20270101.pdf")
    expect(file.blob.size).toBe(4)
    expect(file.itemCount).toBe(1200)
    expect(file.listedCount).toBe(1000)
  })

  it("falls back to a default filename and maps other locales to zh-TW", async () => {
    const urls = mockFetch(() => new Response(new Uint8Array([1]), { status: 200 }))

    const file = await getAssetInventoryFile("csv", DEFAULT_ASSET_EXPORT_FILTERS, "ja", null)

    expect(urls[0]).toContain("/export.csv?scope=mine&lang=zh-TW")
    expect(file.filename).toBe("asset-inventory.csv")
    expect(file.itemCount).toBe(0)
  })
})
