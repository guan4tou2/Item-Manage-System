import type { paths } from "@ims/api-types"

import { apiFetch } from "./client"

export type EinvoicePreview =
  paths["/api/einvoice/parse"]["post"]["responses"]["200"]["content"]["application/json"]
export type EinvoiceItem = EinvoicePreview["items"][number]
export type EinvoiceImportResponse =
  paths["/api/einvoice/import"]["post"]["responses"]["201"]["content"]["application/json"]

/**
 * 解析電子發票 QR Code（不寫入）。失敗時 `detail` 為代碼字串：
 * `einvoice_invalid`／`einvoice_left_required`。
 */
export async function parseEinvoice(
  codes: string[],
  accessToken: string | null,
): Promise<EinvoicePreview> {
  const res = await apiFetch("/einvoice/parse", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ codes }),
  })
  return (await res.json()) as EinvoicePreview
}

/**
 * 匯入為待確認的收據草稿。失敗代碼另有 `einvoice_no_items`（422）與
 * `einvoice_duplicate`（409）。
 */
export async function importEinvoice(
  codes: string[],
  merchant: string | null,
  accessToken: string | null,
): Promise<EinvoiceImportResponse> {
  const res = await apiFetch("/einvoice/import", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ codes, merchant }),
  })
  return (await res.json()) as EinvoiceImportResponse
}
