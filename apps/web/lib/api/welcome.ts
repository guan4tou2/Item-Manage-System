import type { components } from "@ims/api-types"

import { apiFetch } from "./client"

export type SetupSelection = components["schemas"]["SetupSelection"]
export type SetupPreview = components["schemas"]["SetupPreview"]
export type SetupResult = components["schemas"]["SetupResult"]
export type WelcomeVisit = components["schemas"]["WelcomeVisit"]

export async function previewSetup(body: SetupSelection, accessToken: string | null): Promise<SetupPreview> {
  const response = await apiFetch("/welcome/setup/preview", {
    method: "POST", body: JSON.stringify(body), accessToken,
  })
  return response.json()
}

export async function applySetup(body: SetupSelection, accessToken: string | null): Promise<SetupResult> {
  const response = await apiFetch("/welcome/setup", {
    method: "POST", body: JSON.stringify({ ...body, confirm: true }), accessToken,
  })
  return response.json()
}

export async function recordWelcomeVisit(accessToken: string | null): Promise<WelcomeVisit> {
  const response = await apiFetch("/welcome/visit", { method: "POST", accessToken })
  return response.json()
}

export async function dismissWelcomeSummary(until: string, accessToken: string | null): Promise<void> {
  await apiFetch("/welcome/dismiss", { method: "POST", body: JSON.stringify({ until }), accessToken })
}
