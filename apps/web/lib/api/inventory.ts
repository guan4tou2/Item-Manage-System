import type { components } from "@ims/api-types"
import { apiFetch } from "./client"

type Schemas = components["schemas"]
type OptionalAdjustmentFields = "amount" | "measure"
export type InventoryReason = Schemas["Adjustment"]["reason"]
export type InventoryAdjustment = Omit<Schemas["Adjustment"], OptionalAdjustmentFields>
  & Partial<Pick<Schemas["Adjustment"], OptionalAdjustmentFields>>
type AdjustmentResult = Schemas["AdjustmentResult"]
type ActivityResult = Schemas["ActivityResult"]
type Insight = Schemas["Insight"]
export type StockRelocation = Schemas["Relocation"]

export async function adjustInventory(id: string, body: InventoryAdjustment, accessToken: string | null): Promise<AdjustmentResult> {
  return (await apiFetch(`/inventory/items/${id}/adjust`, {
    method: "POST", body: JSON.stringify(body), accessToken,
  })).json()
}

export async function undoAdjustment(id: string, movementId: string, accessToken: string | null): Promise<AdjustmentResult> {
  return (await apiFetch(`/inventory/items/${id}/undo/${movementId}`, { method: "POST", accessToken })).json()
}

export async function listHouseholdActivity(accessToken: string | null): Promise<ActivityResult[]> {
  return (await apiFetch("/inventory/activity", { accessToken })).json()
}

export async function listInventoryInsights(id: string | undefined, accessToken: string | null): Promise<Insight[]> {
  return (await apiFetch(`/inventory/insights${id ? `?item_id=${encodeURIComponent(id)}` : ""}`, { accessToken })).json()
}

export type FrequentUse = Schemas["FrequentUse"]

export async function listFrequentUse(accessToken: string | null): Promise<FrequentUse[]> {
  return (await apiFetch("/inventory/frequent", { accessToken })).json()
}

export async function getStockLocations(id: string, accessToken: string | null): Promise<Schemas["StockLocations"]> {
  return (await apiFetch(`/inventory/items/${id}/locations`, { accessToken })).json()
}

export async function relocateStock(id: string, body: StockRelocation, accessToken: string | null): Promise<Schemas["RelocationResult"]> {
  return (await apiFetch(`/inventory/items/${id}/relocate`, {
    method: "POST", body: JSON.stringify(body), accessToken,
  })).json()
}
