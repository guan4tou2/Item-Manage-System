import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  HOUSEHOLD_INVITE_KEY,
  captureHouseholdInvite,
  clearHouseholdInvite,
  pendingHouseholdInvite,
  postAuthDestination,
} from "./household-invite"

const TOKEN = "A".repeat(43)

function openInviteLink(token = TOKEN) {
  window.history.replaceState(null, "", `/join#${token}`)
  captureHouseholdInvite()
}

describe("household invite handoff", () => {
  beforeEach(() => {
    sessionStorage.clear()
    window.history.replaceState(null, "", "/join")
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("stores the token from the link and removes it from the address bar", () => {
    openInviteLink()
    expect(window.location.hash).toBe("")
    expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBe(TOKEN)
    expect(pendingHouseholdInvite(null)).toBe(TOKEN)
  })

  it("ignores anything that is not an invitation token", () => {
    openInviteLink("not-a-token")
    expect(pendingHouseholdInvite(null)).toBeNull()
    expect(postAuthDestination()).toBe("/dashboard")
  })

  it("brings a signed-out visitor back to /join after signing in", () => {
    openInviteLink()
    expect(pendingHouseholdInvite(null)).toBe(TOKEN)
    expect(postAuthDestination()).toBe("/join")
    expect(pendingHouseholdInvite("user-a")).toBe(TOKEN)
  })

  it("does not follow the next account that signs in on the same tab", () => {
    openInviteLink()
    expect(pendingHouseholdInvite("user-a")).toBe(TOKEN)
    // user-a 沒有接受就登出，user-b 在同一個分頁登入
    expect(postAuthDestination()).toBe("/dashboard")
    expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBeNull()
    expect(pendingHouseholdInvite("user-b")).toBeNull()
  })

  it("is not shown to a different account that opens /join directly", () => {
    openInviteLink()
    expect(pendingHouseholdInvite("user-a")).toBe(TOKEN)
    expect(pendingHouseholdInvite("user-b")).toBeNull()
    expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBeNull()
  })

  it("keeps showing the invitation to the same account across reloads", () => {
    openInviteLink()
    expect(pendingHouseholdInvite("user-a")).toBe(TOKEN)
    expect(pendingHouseholdInvite("user-a")).toBe(TOKEN)
  })

  it("drops an invitation kept longer than its 24-hour lifetime", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2027-01-02T00:00:00Z"))
    openInviteLink()
    vi.setSystemTime(new Date("2027-01-03T00:00:01Z"))
    expect(postAuthDestination()).toBe("/dashboard")
    expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBeNull()
  })

  it("still honours a token stored by the previous version without metadata", () => {
    sessionStorage.setItem(HOUSEHOLD_INVITE_KEY, TOKEN)
    expect(postAuthDestination()).toBe("/join")
    expect(pendingHouseholdInvite("user-a")).toBe(TOKEN)
    expect(postAuthDestination()).toBe("/dashboard")
  })

  it("clears both the token and its metadata", () => {
    openInviteLink()
    clearHouseholdInvite()
    expect(sessionStorage.length).toBe(0)
  })
})
