import { describe, expect, it } from "vitest"

import { isNavActive, NAV_GROUPS, NAV_ITEMS, STATS_MENU_ITEMS } from "./nav-items"

describe("nav-items", () => {
  it("includes household and shopping destinations", () => {
    expect(NAV_ITEMS.map(item => item.href)).toEqual(expect.arrayContaining(["/shopping","/home"]))
  })

  it("puts statistics and reports in the statistics menu", () => {
    expect(STATS_MENU_ITEMS.map((item) => item.href)).toEqual([
      "/statistics",
      "/reports",
    ])
  })

  it("covers every first-level entry exactly once across the four groups", () => {
    expect(NAV_GROUPS.map((group) => group.id)).toEqual([
      "inventory",
      "analysis",
      "collab",
      "system",
    ])

    const grouped = NAV_GROUPS.flatMap((group) => group.items.map((item) => item.key))
    const expected = NAV_ITEMS.map((item) => item.key)
    expect([...grouped].sort()).toEqual([...expected, "reports"].sort())
    expect(new Set(grouped).size).toBe(grouped.length)
  })

  it("has one entry per destination and none for redirect-only routes", () => {
    const hrefs = NAV_ITEMS.map((item) => item.href)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    expect(hrefs).not.toContain("/categories")
    expect(hrefs).not.toContain("/notifications")
    expect(hrefs).toContain("/settings/taxonomy")
  })

  it("marks only the most specific entry as current", () => {
    const find = (key: string) => NAV_ITEMS.find((item) => item.key === key)!
    const active = (pathname: string) => NAV_ITEMS.filter((item) => isNavActive(item, pathname)).map((item) => item.key)
    expect(active("/settings/taxonomy")).toEqual(["categories"])
    expect(active("/settings/profile")).toEqual(["settings"])
    expect(active("/items/abc/edit")).toEqual(["items"])
    expect(active("/home")).toEqual(["home"])
    expect(isNavActive(find("items"), "/items-archive")).toBe(false)
  })
})
