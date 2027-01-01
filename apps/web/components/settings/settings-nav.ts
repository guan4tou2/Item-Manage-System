import type { Route } from "next"

export interface SettingsPageDef {
  /** i18n key under `settings.index.pages.<id>` */
  id: string
  href: Route
  adminOnly?: boolean
  /** 標題／說明不放在 `settings.index.pages` 時，改從這個 i18n 路徑讀 `title`／`description`。 */
  messageKey?: string
}

/** 設定頁入口的 i18n 路徑（其下有 `title` 與 `description`）。 */
export function settingsPageMessageKey(page: SettingsPageDef): string {
  return page.messageKey ?? `settings.index.pages.${page.id}`
}

export interface SettingsGroupDef {
  /** i18n key under `settings.index.groups.<id>` */
  id: string
  pages: readonly SettingsPageDef[]
}

/** 設定頁資訊架構（roadmap §5.2）；首層群組 ≤4、每群組頁面 ≤6。 */
export const SETTINGS_GROUPS: readonly SettingsGroupDef[] = [
  {
    id: "personal",
    pages: [
      { id: "profile", href: "/settings/profile" as Route },
      { id: "password", href: "/settings/password" as Route },
      { id: "linked-accounts", href: "/settings/linked-accounts" as Route, messageKey: "oauth.nav" },
      { id: "preferences", href: "/settings/preferences" as Route },
    ],
  },
  {
    id: "notifications",
    pages: [
      { id: "channels", href: "/settings/channels" as Route },
      { id: "notifications", href: "/settings/notifications" as Route },
      { id: "reminders", href: "/settings/reminders" as Route },
      { id: "reports", href: "/settings/reports" as Route },
    ],
  },
  {
    id: "integrations",
    pages: [
      { id: "webhooks", href: "/settings/webhooks" as Route },
      { id: "tokens", href: "/settings/tokens" as Route },
      { id: "backup", href: "/settings/backup" as Route },
      { id: "data", href: "/settings/data" as Route },
      { id: "customization", href: "/settings/customization" as Route },
      { id: "taxonomy", href: "/settings/taxonomy" as Route },
    ],
  },
  {
    id: "admin",
    pages: [
      { id: "operations", href: "/settings/operations" as Route, adminOnly: true },
      { id: "members", href: "/settings/members" as Route, adminOnly: true },
      { id: "invites", href: "/settings/invites" as Route, adminOnly: true, messageKey: "invites.nav" },
      { id: "audit", href: "/settings/audit" as Route, adminOnly: true },
    ],
  },
]
