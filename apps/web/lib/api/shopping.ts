import type { components } from "@ims/api-types"

import { apiFetch } from "./client"

export type ShoppingAction = components["schemas"]["ShoppingChange"]["action"]
export type ShoppingChange = components["schemas"]["ShoppingChange"]
export type ShoppingCreate = components["schemas"]["ShoppingCreate"]
export type ShoppingEntry = components["schemas"]["ShoppingEntryRead"]
export type ShoppingEvent = components["schemas"]["ShoppingEventRead"]
export type ShoppingPage = components["schemas"]["ShoppingPage"]

export interface ShoppingFilters {
  history: boolean
  scope: string
  item?: string
  offset: number
  suggestionsOffset: number
  store?: string
}

export async function listShopping(params: ShoppingFilters, accessToken: string | null): Promise<ShoppingPage> {
  const query = new URLSearchParams({
    history: String(params.history),
    offset: String(params.offset),
    suggestions_offset: String(params.suggestionsOffset),
  })
  if (params.scope === "personal") query.set("personal", "true")
  else if (params.scope !== "all") query.set("household_id", params.scope)
  if (params.item) query.set("focus_item", params.item)
  if (params.store) query.set("store", params.store)
  return (await apiFetch(`/shopping?${query}`, { accessToken })).json()
}

export async function addToShopping(body: ShoppingCreate, accessToken: string | null): Promise<ShoppingEntry> {
  return (await apiFetch("/shopping", { method: "POST", body: JSON.stringify(body), accessToken })).json()
}

export async function changeShopping(
  id: string, body: ShoppingChange, accessToken: string | null,
): Promise<ShoppingEntry> {
  return (await apiFetch(`/shopping/${id}/actions`, { method: "POST", body: JSON.stringify(body), accessToken })).json()
}

export async function shoppingEvents(id: string, accessToken: string | null): Promise<ShoppingEvent[]> {
  return (await apiFetch(`/shopping/${id}/events`, { accessToken })).json()
}

export type ShoppingBudget = components["schemas"]["ShoppingBudgetRead"]
export type ShoppingBudgetWrite = components["schemas"]["ShoppingBudgetWrite"]
export type ShoppingPrice = components["schemas"]["ShoppingPriceRead"]
export type ShoppingFrequent = components["schemas"]["ShoppingFrequentRead"]

export async function shoppingBudget(body: Omit<ShoppingBudgetWrite, "amount">, accessToken: string | null): Promise<ShoppingBudget> {
  const query = new URLSearchParams({ month: body.month, currency: body.currency })
  if (body.household_id) query.set("household_id", body.household_id)
  return (await apiFetch(`/shopping/budget?${query}`, { accessToken })).json()
}

export async function saveShoppingBudget(body: ShoppingBudgetWrite, accessToken: string | null): Promise<ShoppingBudget> {
  return (await apiFetch("/shopping/budget", { method: "PUT", accessToken, body: JSON.stringify(body) })).json()
}

export async function shoppingPrices(id: string, accessToken: string | null): Promise<ShoppingPrice[]> {
  return (await apiFetch(`/shopping/prices/${id}`, { accessToken })).json()
}

export async function frequentShopping(scope: string, accessToken: string | null): Promise<ShoppingFrequent[]> {
  const query = new URLSearchParams()
  if (scope === "personal") query.set("personal", "true")
  else if (scope !== "all") query.set("household_id", scope)
  return (await apiFetch(`/shopping/frequent?${query}`, { accessToken })).json()
}
