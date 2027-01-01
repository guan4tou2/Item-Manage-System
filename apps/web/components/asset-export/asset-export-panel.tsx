"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

import { AssetExportDialog } from "./asset-export-dialog"

/** 設定 › 資料匯出入 的財產清冊入口；唯讀家人也可匯出（純讀取）。 */
export function AssetExportPanel() {
  const t = useTranslations("assetExport")
  const [open, setOpen] = useState(false)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("description")}</p>
        <Button variant="outline" onClick={() => setOpen(true)}>
          {t("open")}
        </Button>
        {open ? <AssetExportDialog open onOpenChange={setOpen} /> : null}
      </CardContent>
    </Card>
  )
}
