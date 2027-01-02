"use client"

import { useTranslations } from "next-intl"

import { ApiTokensPanel } from "@/components/settings/api-tokens-panel"
import { SettingsPageShell } from "@/components/settings/settings-page-shell"

export default function SettingsTokensPage() {
  const t = useTranslations()
  return (
    <SettingsPageShell
      width="wide"
      title={t("settings.index.pages.tokens.title")}
    >
      <ApiTokensPanel />
    </SettingsPageShell>
  )
}
