import type { Route } from "next"

export interface SettingsPageDef {
  /** i18n key under `settings.index.pages.<id>` */
  id: string
  href: Route
  adminOnly?: boolean
  /** 標題／關鍵字不放在 `settings.index.pages` 時，改從這個 i18n 路徑讀 `title`／`keywords`。 */
  messageKey?: string
}

/** 設定頁入口的 i18n 路徑（其下有 `title` 與搜尋用、不顯示的 `keywords`）。 */
export function settingsPageMessageKey(page: SettingsPageDef): string {
  return page.messageKey ?? `settings.index.pages.${page.id}`
}

export interface SettingsGroupDef {
  /** i18n key under `settings.index.groups.<id>` */
  id: string
  pages: readonly SettingsPageDef[]
}

/**
 * 設定的資訊架構（Phase 59）。順序就是家人會用到的頻率：
 * 每天會碰的帳號與通知 → 家庭成員（管理員）→ 資料 → 選用的連線 → 進階。
 *
 * - LINE、Google、Telegram、Email、瀏覽器推播只出現在「選用的連線」，其他頁面不預設它們存在。
 * - `adminOnly` 的頁面對非管理員完全不列出；整個群組都不可見時連群組標題也不顯示。
 * - 每群最多六個入口（NAV-06）。
 */
export const SETTINGS_GROUPS: readonly SettingsGroupDef[] = [
  {
    id: "account",
    pages: [
      { id: "profile", href: "/settings/profile" as Route },
      { id: "password", href: "/settings/password" as Route },
      { id: "preferences", href: "/settings/preferences" as Route },
    ],
  },
  {
    id: "notifications",
    pages: [
      { id: "notifications", href: "/settings/notifications" as Route },
      { id: "reminders", href: "/settings/reminders" as Route },
      { id: "reports", href: "/settings/reports" as Route },
    ],
  },
  {
    id: "family",
    pages: [
      { id: "members", href: "/settings/members" as Route, adminOnly: true },
      { id: "invites", href: "/settings/invites" as Route, adminOnly: true, messageKey: "invites.nav" },
    ],
  },
  {
    id: "data",
    pages: [
      { id: "data", href: "/settings/data" as Route },
      { id: "backup", href: "/settings/backup" as Route },
      { id: "taxonomy", href: "/settings/taxonomy" as Route },
    ],
  },
  {
    id: "connections",
    pages: [
      { id: "linked-accounts", href: "/settings/linked-accounts" as Route, messageKey: "oauth.nav" },
      { id: "channels", href: "/settings/channels" as Route },
      { id: "assistant", href: "/settings/assistant" as Route, messageKey: "settings.assistant" },
    ],
  },
  {
    id: "advanced",
    pages: [
      { id: "customization", href: "/settings/customization" as Route },
      { id: "webhooks", href: "/settings/webhooks" as Route },
      { id: "tokens", href: "/settings/tokens" as Route },
      { id: "operations", href: "/settings/operations" as Route, adminOnly: true },
      { id: "audit", href: "/settings/audit" as Route, adminOnly: true },
    ],
  },
]

/** 桌面直接進入設定時顯示的第一頁（索引只在手機與平板出現）。 */
export const SETTINGS_FIRST_PAGE = "/settings/profile" as Route

/** 側欄常駐的最小寬度，與 AppShell 切換頂部導覽的斷點一致。 */
export const SETTINGS_DESKTOP_QUERY = "(min-width: 1024px)"
