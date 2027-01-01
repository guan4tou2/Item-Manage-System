import { beforeEach, describe, expect, it } from "vitest"

import {
  SIGNUP_INVITE_KEY,
  captureSignupInvite,
  clearSignupInvite,
  safeNextPath,
  signupInviteLink,
} from "./signup-invite"

const TOKEN = "Ab3_-".repeat(8) + "xyz"

describe("signup invite helpers", () => {
  beforeEach(() => {
    sessionStorage.clear()
    window.history.replaceState(null, "", "/signup")
  })

  it("builds links that keep the token in the fragment", () => {
    const link = signupInviteLink("https://ims.example.com", TOKEN)
    expect(link).toBe(`https://ims.example.com/signup#invite=${TOKEN}`)
    expect(new URL(link).search).toBe("")
  })

  it("captures the token once and strips it from the address bar", () => {
    window.history.replaceState(null, "", `/signup?lang=en#invite=${TOKEN}`)
    expect(captureSignupInvite()).toBe(TOKEN)
    expect(window.location.hash).toBe("")
    expect(window.location.search).toBe("?lang=en")
    // 重新整理後仍在（同一個分頁的 sessionStorage）
    expect(captureSignupInvite()).toBe(TOKEN)
    clearSignupInvite()
    expect(captureSignupInvite()).toBeNull()
  })

  it.each(["#invite=short", "#invite=" + "a".repeat(44), "#invite=" + "a".repeat(42) + "!", "#other"])(
    "rejects %s",
    (hash) => {
      window.history.replaceState(null, "", `/signup${hash}`)
      expect(captureSignupInvite()).toBeNull()
      expect(sessionStorage.getItem(SIGNUP_INVITE_KEY)).toBeNull()
    },
  )

  it.each([
    ["/dashboard", "/dashboard"],
    ["/join", "/join"],
    ["/items?tab=1", "/items?tab=1"],
    ["//evil.example.net", null],
    ["/\\evil.example.net", null],
    ["https://evil.example.net", null],
    ["javascript:alert(1)", null],
    ["/a\nb", null],
    ["", null],
    [null, null],
  ])("safeNextPath(%j) → %j", (value, expected) => {
    expect(safeNextPath(value)).toBe(expected)
  })
})
