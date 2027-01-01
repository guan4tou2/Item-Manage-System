"use client"

import { useTranslations } from "next-intl"

import { LinkedAccountsPanel } from "@/components/settings/linked-accounts-panel"
import { SettingsPageShell } from "@/components/settings/settings-page-shell"

export default function SettingsLinkedAccountsPage() {
  const t = useTranslations("oauth.nav")
  return (
    <SettingsPageShell title={t("title")} description={t("description")}>
      <LinkedAccountsPanel />
    </SettingsPageShell>
  )
}
