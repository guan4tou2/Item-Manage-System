"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"

import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"

import { AssetExportDialog } from "./asset-export-dialog"

/** 設定 › 資料匯出入 的財產清冊入口；唯讀家人也可匯出（純讀取）。 */
export function AssetExportPanel() {
  const t = useTranslations("assetExport")
  const [open, setOpen] = useState(false)

  return (
    <SettingsSection id="asset-export-title" title={t("title")} description={t("description")}>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t("open")}
      </Button>
      {open ? <AssetExportDialog open onOpenChange={setOpen} /> : null}
    </SettingsSection>
  )
}
