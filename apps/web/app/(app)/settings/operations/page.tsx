"use client"

import { useTranslations } from "next-intl"

import { AdminOnly } from "@/components/settings/admin-only"
import { OperationsPanel } from "@/components/settings/operations-panel"
import { SettingsPageShell } from "@/components/settings/settings-page-shell"

export default function SettingsOperationsPage() {
  const t = useTranslations()
  return (
    <SettingsPageShell
      title={t("settings.index.pages.operations.title")}
      description={t("settings.index.pages.operations.description")}
    >
      <AdminOnly>
        <OperationsPanel />
      </AdminOnly>
    </SettingsPageShell>
  )
}
