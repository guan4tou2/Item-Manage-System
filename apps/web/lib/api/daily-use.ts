import type { components } from "@ims/api-types"
import { apiFetch } from "./client"

type Schemas = components["schemas"]
export type DailyUse = Schemas["DailyUseRead"]
export type DailyUseRow = Schemas["DailyUseRow"]
export type DailyUseInput = { per_day: number; dose_unit: string; unit_amount: number; remaining: number }

const path = (itemId: string) => `/items/${itemId}/daily-use`

export async function getDailyUse(itemId: string, accessToken: string | null): Promise<DailyUse | null> {
  return (await apiFetch(path(itemId), { accessToken })).json()
}

export async function saveDailyUse(itemId: string, body: DailyUseInput, accessToken: string | null): Promise<DailyUse> {
  return (await apiFetch(path(itemId), { method: "PUT", body: JSON.stringify(body), accessToken })).json()
}

export async function removeDailyUse(itemId: string, accessToken: string | null): Promise<void> {
  await apiFetch(path(itemId), { method: "DELETE", accessToken })
}

export async function listRunningOut(accessToken: string | null): Promise<DailyUseRow[]> {
  return (await apiFetch("/daily-use/running-out", { accessToken })).json()
}
