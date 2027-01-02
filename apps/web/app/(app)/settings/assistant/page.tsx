"use client"

import { useTranslations } from "next-intl"

import { AssistantPanel } from "@/components/settings/assistant-panel"
import { SettingsPageShell } from "@/components/settings/settings-page-shell"

export default function SettingsAssistantPage() {
  const t = useTranslations("settings.assistant")
  return (
    <SettingsPageShell title={t("title")} description={t("description")}>
      <AssistantPanel />
    </SettingsPageShell>
  )
}
