import { beforeEach, describe, expect, it } from "vitest"

import { loginUrl, loginUrlForCurrentPage, markSignedOut, readReturnPath, safeReturnPath } from "./return-path"

describe("safeReturnPath", () => {
  it.each([
    ["/items/42/edit", "/items/42/edit"],
    ["/items?q=%E9%9B%BB%E6%B1%A0&page=2", "/items?q=%E9%9B%BB%E6%B1%A0&page=2"],
    ["/settings/notifications#email", "/settings/notifications#email"],
  ])("keeps the same-origin path %j", (value, expected) => {
    expect(safeReturnPath(value)).toBe(expected)
  })

  it.each([
    "https://evil.example.net/items",
    "http://evil.example.net",
    "//evil.example.net/items",
    "///evil.example.net",
    "/\\evil.example.net",
    "\\\\evil.example.net",
    "/items\\..\\x",
    "javascript:alert(1)",
    "data:text/html,x",
    "items/42",
    "evil.example.net",
    " /items",
    "/items\n/x",
    "/\t/evil.example.net",
    "/items/../../login",
    "/./items",
    "/.//evil.example.net",
    "/%2e//evil.example.net/x",
    "/%2E%2e//evil.example.net",
    "/a/%2e%2e//evil.example.net",
    "/%2F%2Fevil.example.net",
    "/%5Cevil.example.net",
    "/%",
    "/..",
    "",
    "/",
    "/login",
    "/login?next=/items",
    "/signup",
    "/oauth/callback?code=1",
    "/" + "a".repeat(600),
  ])("rejects %j", (value) => {
    expect(safeReturnPath(value)).toBeNull()
  })

  it("rejects missing values", () => {
    expect(safeReturnPath(null)).toBeNull()
    expect(safeReturnPath(undefined)).toBeNull()
  })
})

describe("loginUrl", () => {
  it("adds an encoded next only for safe paths", () => {
    expect(loginUrl("/items/42/edit?tab=a&b=1")).toBe("/login?next=%2Fitems%2F42%2Fedit%3Ftab%3Da%26b%3D1")
    expect(loginUrl("//evil.example.net")).toBe("/login")
    expect(loginUrl(null)).toBe("/login")
  })
})

describe("current page", () => {
  beforeEach(() => {
    sessionStorage.clear()
    window.history.replaceState(null, "", "/")
  })

  it("returns to the page the session ended on", () => {
    window.history.replaceState(null, "", "/items/new?template=3")
    expect(loginUrlForCurrentPage()).toBe("/login?next=%2Fitems%2Fnew%3Ftemplate%3D3")
  })

  it("does not return after a deliberate sign-out, once", () => {
    window.history.replaceState(null, "", "/items/new")
    markSignedOut()
    expect(loginUrlForCurrentPage()).toBe("/login")
    expect(loginUrlForCurrentPage()).toBe("/login?next=%2Fitems%2Fnew")
  })

  it("reads a safe next from the login URL and ignores an unsafe one", () => {
    window.history.replaceState(null, "", "/login?next=%2Fitems%2F42")
    expect(readReturnPath()).toBe("/items/42")
    window.history.replaceState(null, "", "/login?next=https%3A%2F%2Fevil.example.net")
    expect(readReturnPath()).toBeNull()
    window.history.replaceState(null, "", "/login?next=%2F%2Fevil.example.net")
    expect(readReturnPath()).toBeNull()
  })
})
