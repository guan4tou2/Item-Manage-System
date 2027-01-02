import type { paths } from "@ims/api-types"

import { apiFetch } from "./client"

export type BulkImportSummary =
  paths["/api/items/bulk-import"]["post"]["responses"]["200"]["content"]["application/json"]

/** CSV 標題列的語言：`zh-TW` 是中文欄名，其餘用英文欄名（匯入時兩種都收）。 */
export type CsvLanguage = "en" | "zh-TW"

export function csvLanguage(locale: string): CsvLanguage {
  return locale === "zh-TW" ? "zh-TW" : "en"
}

export interface CsvExportOptions {
  lang?: CsvLanguage
  /** `visible` 含家人分享的物品（對自己隱藏的成本與備註留空）；預設只有自己的。 */
  scope?: "mine" | "visible"
}

/** Downloads the CSV by streaming the Blob into an object URL and clicking. */
export async function downloadItemsCsv(
  accessToken: string | null,
  { lang = "en", scope = "mine" }: CsvExportOptions = {},
): Promise<void> {
  const res = await apiFetch(`/items/export.csv?lang=${lang}&scope=${scope}`, { accessToken })
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement("a")
    a.href = url
    a.download = "items.csv"
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    // Defer revoke slightly so the browser can start the download
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

/** 匯入範本（只有標題列，UTF-8 含 BOM）：欄位與匯出檔相同，去掉唯讀欄。 */
export async function fetchImportTemplate(
  accessToken: string | null,
  lang: CsvLanguage = "en",
): Promise<string> {
  const res = await apiFetch(`/items/import-template.csv?lang=${lang}`, { accessToken })
  return res.text()
}

export async function importItemsCsv(
  file: File,
  accessToken: string | null,
): Promise<BulkImportSummary> {
  const form = new FormData()
  form.append("file", file)
  const res = await apiFetch("/items/bulk-import", {
    method: "POST",
    body: form,
    accessToken,
  })
  return (await res.json()) as BulkImportSummary
}
