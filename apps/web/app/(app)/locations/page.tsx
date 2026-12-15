"use client"

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { useTranslations } from "next-intl"

import { LocationsPanel } from "@/components/taxonomy/locations-panel"

export default function LocationsPage() {
  const t = useTranslations()
  return (
    <PageFrame>
      <PageTitle>{t("nav.locations")}</PageTitle>
      <LocationsPanel />
    </PageFrame>
  )
}
