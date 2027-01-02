import { describe, expect, it } from "vitest"

import { showAiEntry } from "./ai-availability"

describe("showAiEntry", () => {
  it("hides AI entries while the deployment status is still loading", () => {
    expect(showAiEntry({ enabled: undefined, isPending: true })).toBe(false)
  })

  it("hides AI entries when the deployment has no AI configured", () => {
    expect(showAiEntry({ enabled: false, isPending: false })).toBe(false)
  })

  it("shows AI entries when AI is configured", () => {
    expect(showAiEntry({ enabled: true, isPending: false })).toBe(true)
    // 背景重新查詢時沿用已知的結果
    expect(showAiEntry({ enabled: true, isPending: true })).toBe(true)
  })

  it("keeps AI entries when the status request failed, so each feature reports its own error", () => {
    expect(showAiEntry({ enabled: undefined, isPending: false })).toBe(true)
  })
})
