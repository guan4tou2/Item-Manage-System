import type { components } from "@ims/api-types"

import { ApiError, apiFetch } from "./client"

type Schemas = components["schemas"]
export type Voucher = Schemas["VoucherRead"]
export type VoucherCode = { value: string; format: NonNullable<Schemas["VoucherCode"]["format"]> }
export type VoucherInput = Schemas["VoucherCreate"]
export type VoucherPatch = Schemas["VoucherUpdate"]

const path = (id: string) => `/vouchers/${id}`

export async function listVouchers(accessToken: string | null): Promise<Voucher[]> {
  return (await apiFetch("/vouchers", { accessToken })).json()
}

export async function getVoucher(id: string, accessToken: string | null): Promise<Voucher> {
  return (await apiFetch(path(id), { accessToken })).json()
}

export async function createVoucher(body: VoucherInput, accessToken: string | null): Promise<Voucher> {
  return (await apiFetch("/vouchers", { method: "POST", body: JSON.stringify(body), accessToken })).json()
}

export async function updateVoucher(id: string, body: VoucherPatch, accessToken: string | null): Promise<Voucher> {
  return (await apiFetch(path(id), { method: "PATCH", body: JSON.stringify(body), accessToken })).json()
}

export async function deleteVoucher(id: string, accessToken: string | null): Promise<void> {
  await apiFetch(path(id), { method: "DELETE", accessToken })
}

/** 標示用了一次，或改回來。`usesCount` 是畫面上看到的已用次數。 */
export async function changeVoucherUses(
  id: string, action: "use" | "unuse", usesCount: number, accessToken: string | null,
): Promise<Voucher> {
  return (await apiFetch(`${path(id)}/${action}`, {
    method: "POST", body: JSON.stringify({ uses_count: usesCount }), accessToken,
  })).json()
}

/** 讀出圖片上的所有條碼；在自己的伺服器上讀，圖片不會送到別處。 */
export async function readVoucherImage(imageId: string, accessToken: string | null): Promise<VoucherCode[]> {
  const response = await apiFetch("/vouchers/read-image", {
    method: "POST", body: JSON.stringify({ image_id: imageId }), accessToken,
  })
  return (await response.json()).codes
}

/** 家人剛好先用掉了：是誰、什麼時候。不是這種情況時回 null。 */
export function usedByOther(error: unknown): { by: string | null; at: string | null } | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const detail = (error.body as { detail?: { code?: string; by?: string | null; at?: string | null } } | null)?.detail
  return detail?.code === "voucher_changed" ? { by: detail.by ?? null, at: detail.at ?? null } : null
}
