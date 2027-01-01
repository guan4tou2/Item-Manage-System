"use client"

import { useTranslations } from "next-intl"

import { AdminOnly } from "@/components/settings/admin-only"
import { InvitesPanel } from "@/components/settings/invites-panel"
import { SettingsPageShell } from "@/components/settings/settings-page-shell"

export default function SettingsInvitesPage() {
  const t = useTranslations("invites.nav")
  return (
    <SettingsPageShell title={t("title")} description={t("description")}>
      <AdminOnly>
        <InvitesPanel />
      </AdminOnly>
    </SettingsPageShell>
  )
}
