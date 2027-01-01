import type { paths } from "@ims/api-types"

import { apiFetch } from "./client"

/** Phase 58：財產清冊匯出（PDF／CSV）。 */
export type AssetInventorySummary =
  paths["/api/asset-inventory/summary"]["get"]["responses"]["200"]["content"]["application/json"]

export type AssetExportScope = "mine" | "visible"
export type AssetExportFormat = "pdf" | "csv"

export interface AssetExportFilters {
  scope: AssetExportScope
  locationId: number | null
  categoryId: number | null
  /** 已驗證的非負金額字串；空字串＝不篩選 */
  minValue: string
  withAssetFile: boolean
}

export const DEFAULT_ASSET_EXPORT_FILTERS: AssetExportFilters = {
  scope: "mine",
  locationId: null,
  categoryId: null,
  minValue: "",
  withAssetFile: false,
}

/** 金額欄位：空白或非負數字（最多兩位小數）才視為有效。 */
export function isValidMinValue(raw: string): boolean {
  const text = raw.trim()
  return text === "" || /^\d{1,10}(\.\d{1,2})?$/.test(text)
}

export function assetExportParams(filters: AssetExportFilters): URLSearchParams {
  const params = new URLSearchParams()
  params.set("scope", filters.scope)
  if (filters.locationId != null) params.set("location_id", String(filters.locationId))
  if (filters.categoryId != null) params.set("category_id", String(filters.categoryId))
  const minValue = filters.minValue.trim()
  if (minValue !== "" && Number(minValue) > 0) params.set("min_value", minValue)
  if (filters.withAssetFile) params.set("with_asset_file", "true")
  return params
}

export async function getAssetInventorySummary(
  filters: AssetExportFilters,
  accessToken: string | null,
): Promise<AssetInventorySummary> {
  const res = await apiFetch(`/asset-inventory/summary?${assetExportParams(filters)}`, {
    accessToken,
  })
  return (await res.json()) as AssetInventorySummary
}

export interface AssetInventoryFile {
  blob: Blob
  filename: string
  /** 符合條件的總件數與實際列出的件數（超過上限時兩者不同） */
  itemCount: number
  listedCount: number
}

/** 以 fetch 帶 Bearer 下載（不能直接用 `<a href>`）；檔名以 `Content-Disposition` 為準。 */
export async function getAssetInventoryFile(
  format: AssetExportFormat,
  filters: AssetExportFilters,
  locale: string,
  accessToken: string | null,
): Promise<AssetInventoryFile> {
  const params = assetExportParams(filters)
  params.set("lang", locale === "en" ? "en" : "zh-TW")
  const res = await apiFetch(`/asset-inventory/export.${format}?${params}`, { accessToken })
  const match = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")
  const count = (name: string) => Number(res.headers.get(name) ?? "0") || 0
  return {
    blob: await res.blob(),
    filename: match?.[1] ?? `asset-inventory.${format}`,
    itemCount: count("x-asset-inventory-items"),
    listedCount: count("x-asset-inventory-listed"),
  }
}

/** 把 Blob 交給瀏覽器存檔；稍後才釋放 object URL，讓下載有時間開始。 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = filename
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
