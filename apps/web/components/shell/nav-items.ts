import type { Route } from "next"

export type NavKey =
  | "home"
  | "shopping"
  | "vouchers"
  | "dashboard"
  | "items"
  | "stocktakes"
  | "categories"
  | "locations"
  | "scan"
  | "statistics"
  | "reports"
  | "lists"
  | "collab"
  | "settings"

export interface NavItem {
  key: NavKey
  href: Route
  /** i18n key for label */
  labelKey: string
}

/**
 * 首層導覽（桌面橫列／行動 drawer 群組共同來源）。
 * 通知不在這裡：頁首的鈴鐺在每個寬度都常駐，再列一次就是重複的入口。
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { key: "dashboard", href: "/dashboard", labelKey: "nav.dashboard" },
  { key: "items", href: "/items", labelKey: "nav.items" },
  { key: "scan", href: "/scan" as Route, labelKey: "nav.scan" },
  { key: "shopping", href: "/shopping", labelKey: "home.shopping" },
  { key: "home", href: "/home", labelKey: "home.title" },
  { key: "vouchers", href: "/vouchers" as Route, labelKey: "nav.vouchers" },
  { key: "stocktakes", href: "/stocktakes" as Route, labelKey: "nav.stocktakes" },
  { key: "categories", href: "/settings/taxonomy" as Route, labelKey: "nav.taxonomy" },
  { key: "locations", href: "/locations" as Route, labelKey: "nav.locations" },
  { key: "statistics", href: "/statistics", labelKey: "nav.statistics" },
  { key: "lists", href: "/lists", labelKey: "nav.lists" },
  { key: "collab", href: "/collaboration", labelKey: "nav.collab" },
  { key: "settings", href: "/settings", labelKey: "nav.settings" },
]

/**
 * 目前頁面屬於哪個入口：網址相同或在它底下，而且沒有更精確的入口
 * （`/settings/taxonomy` 算「分類與標籤」，不同時標示「設定」）。
 */
export function isNavActive(item: Pick<NavItem, "href">, pathname: string): boolean {
  const under = (href: string) => pathname === href || pathname.startsWith(`${href}/`)
  if (!under(item.href)) return false
  return !NAV_ITEMS.some((other) => other.href.length > item.href.length && under(other.href))
}

const STATISTICS_ITEM: NavItem = {
  key: "statistics",
  href: "/statistics",
  labelKey: "nav.statistics",
}

const REPORTS_ITEM: NavItem = {
  key: "reports",
  href: "/reports" as Route,
  labelKey: "nav.reports",
}

/** 桌面「統計」下拉第二層（D8）。 */
export const STATS_MENU_ITEMS: readonly NavItem[] = [STATISTICS_ITEM, REPORTS_ITEM]

export type NavGroupId = "inventory" | "analysis" | "collab" | "system"

export interface NavGroup {
  id: NavGroupId
  /** i18n key under `nav.groups.<id>` */
  labelKey: string
  items: readonly NavItem[]
}

function pick(...keys: NavKey[]): NavItem[] {
  return keys.map((key) => {
    const item = NAV_ITEMS.find((candidate) => candidate.key === key)
    if (!item) throw new Error(`unknown nav key: ${key}`)
    return item
  })
}

/** 行動 drawer 的 4 群組（D8）：物品／分析／協作／系統。 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "inventory",
    labelKey: "nav.groups.inventory",
    items: pick("dashboard", "items", "scan", "stocktakes", "categories", "locations"),
  },
  {
    id: "analysis",
    labelKey: "nav.groups.analysis",
    items: [STATISTICS_ITEM, REPORTS_ITEM],
  },
  {
    id: "collab",
    labelKey: "nav.groups.collab",
    items: pick("home", "shopping", "vouchers", "lists", "collab"),
  },
  {
    id: "system",
    labelKey: "nav.groups.system",
    items: pick("settings"),
  },
]
