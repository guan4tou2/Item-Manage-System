import type { components } from "@ims/api-types"

import { apiFetch } from "./client"

export type SettlementBoard = components["schemas"]["SettlementBoard"]
export type AdvanceWrite = components["schemas"]["AdvanceWrite"]
export type AdvanceRead = components["schemas"]["AdvanceRead"]
export type ShareRead = components["schemas"]["ShareRead"]
export type PaymentWrite = components["schemas"]["PaymentWrite"]

export async function settlementBoard(group: string, accessToken: string | null): Promise<SettlementBoard> {
  return (await apiFetch(`/settlements/${group}`, { accessToken })).json()
}

export async function createAdvance(
  group: string, receipt: string, body: AdvanceWrite, accessToken: string | null,
): Promise<AdvanceRead> {
  return (await apiFetch(`/settlements/${group}/receipts/${receipt}`, {
    method: "POST", body: JSON.stringify(body), accessToken,
  })).json()
}

export async function confirmPayment(
  group: string, advance: string, share: string, body: PaymentWrite, accessToken: string | null,
): Promise<AdvanceRead> {
  return (await apiFetch(`/settlements/${group}/${advance}/shares/${share}/payments`, {
    method: "POST", body: JSON.stringify(body), accessToken,
  })).json()
}
