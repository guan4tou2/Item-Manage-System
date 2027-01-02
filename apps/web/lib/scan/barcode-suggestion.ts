import type { BarcodeLookup } from "@/lib/api/barcodes"

/**
 * Phase 57：掃到「系統裡沒有的商品條碼」時，從 lookup 結果整理出可帶入新增表單的建議值。
 * 順序與 API 一致：家中紀錄優先，其次外部資料庫。這裡只整理資料，不建立任何物品。
 */
export type SuggestionSource = "history" | "openfoodfacts" | "openlibrary" | (string & {})

export interface BarcodeSuggestion {
  source: SuggestionSource
  name: string
  description: string
  unit: string
  packSize: number | null
  categoryId: number | null
  mergedInto: { id: string; name: string } | null
  sourceUrl: string | null
}

export type UnknownBarcodeState =
  | "history"
  | "ok"
  | "not_found"
  | "unavailable"
  | "rate_limited"
  | "disabled"
  | "unsupported"

const SOURCE_PAGE_HOSTS = new Set(["world.openfoodfacts.org", "openlibrary.org"])

/** 來源頁連結只接受已知主機的 https 網址（API 已過濾；用戶端再擋一次）。 */
export function safeSourceUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && SOURCE_PAGE_HOSTS.has(url.hostname) ? url.href : null
  } catch {
    return null
  }
}

export function suggestionFromLookup(result: BarcodeLookup): BarcodeSuggestion | null {
  if (result.local_matches.length > 0) return null
  const history = result.history
  if (history && history.name) {
    return {
      source: "history",
      name: history.name,
      description: history.description ?? "",
      unit: history.unit ?? "",
      packSize: history.pack_size && history.pack_size > 1 ? history.pack_size : null,
      categoryId: history.category_id ?? null,
      mergedInto: history.merged_into ?? null,
      sourceUrl: null,
    }
  }
  const external = result.external
  if (result.external_status === "ok" && external && external.name) {
    return {
      source: external.source,
      name: external.name,
      description: external.description ?? "",
      unit: "",
      packSize: null,
      categoryId: external.suggested_category_id ?? null,
      mergedInto: null,
      sourceUrl: safeSourceUrl(external.source_url),
    }
  }
  return null
}

export function unknownBarcodeState(result: BarcodeLookup): UnknownBarcodeState {
  const suggestion = suggestionFromLookup(result)
  if (suggestion) return suggestion.source === "history" ? "history" : "ok"
  switch (result.external_status) {
    case "not_found":
    case "unavailable":
    case "rate_limited":
    case "disabled":
      return result.external_status
    default:
      // unsupported、未知狀態、或 ok 但沒有可用名稱：只提供以條碼新增
      return "unsupported"
  }
}

export function newItemHref(code: string): string {
  return `/items/new?barcode=${encodeURIComponent(code)}`
}
