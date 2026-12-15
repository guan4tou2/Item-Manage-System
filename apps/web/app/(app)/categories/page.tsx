"use client"

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { useTranslations } from "next-intl"

import { CategoriesPanel } from "@/components/taxonomy/categories-panel"

export default function CategoriesPage() {
  const t = useTranslations()
  return (
    <PageFrame>
      <PageTitle>{t("nav.categories")}</PageTitle>
      <CategoriesPanel />
    </PageFrame>
  )
}
