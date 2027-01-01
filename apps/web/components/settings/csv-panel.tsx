"use client"

import { useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import type { BulkImportSummary } from "@/lib/api/items-bulk"
import { downloadItemsCsv, importItemsCsv } from "@/lib/api/items-bulk"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { usePreferences } from "@/lib/preferences/use-preferences"
import { EditableOnly } from "@/components/common/editable-only"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"

/** 匯入接受的欄位，順序與範例檔一致（`csv_service.py`）。只有 name 必填。 */
export const IMPORT_COLUMNS = [
  "name",
  "quantity",
  "min_quantity",
  "cost",
  "currency",
  "description",
  "notes",
  "category_name",
  "location_floor",
  "location_room",
  "location_zone",
  "warehouse_name",
] as const

/** 範例檔：欄名列加一列示範，幣別用帳號的幣別，避免一匯入就因幣別不符被拒。 */
export function sampleCsv(currency: string, example: readonly string[]): string {
  const row = example.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell))
  row[IMPORT_COLUMNS.indexOf("currency")] = currency
  // BOM 讓 Excel 以 UTF-8 開啟
  return `\uFEFF${IMPORT_COLUMNS.join(",")}\r\n${row.join(",")}\r\n`
}

function saveText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function CsvPanel() {
  const t = useTranslations("settings.csv")
  const token = useAccessToken()
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  const prefs = usePreferences()
  const fileRef = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [summary, setSummary] = useState<BulkImportSummary | null>(null)

  async function handleExport() {
    setExporting(true)
    try {
      await downloadItemsCsv(token)
      toast.success(t("toast.exportDone"))
    } catch (error) {
      toast.error(describe(error, t("toast.exportFailed")))
    } finally {
      setExporting(false)
    }
  }

  async function handleImport(file: File) {
    setImporting(true)
    setSummary(null)
    try {
      const result = await importItemsCsv(file, token)
      setSummary(result)
      if (result.created_count > 0) {
        toast.success(t("toast.imported", { count: result.created_count }))
        qc.invalidateQueries({ queryKey: ["items"] })
        qc.invalidateQueries({ queryKey: ["stats"] })
      } else if (result.errors.length > 0) {
        toast.error(t("toast.importFailedWithErrors"))
      }
    } catch (error) {
      toast.error(describe(error, t("toast.importFailed")))
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  return (
    <>
      <SettingsSection id="csv-export-title" title={t("exportTitle")} description={t("exportDescription")}>
        <Button variant="outline" onClick={() => void handleExport()} disabled={exporting} aria-busy={exporting}>
          {t("downloadCsv")}
        </Button>
      </SettingsSection>

      {/* 匯入為寫入操作：viewer 不渲染（匯出維持可用） */}
      <EditableOnly>
        <SettingsSection id="csv-import-title" title={t("importTitle")} description={t("importDescription")}>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => fileRef.current?.click()} disabled={importing} aria-busy={importing}>
              {t("selectCsvImport")}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                saveText(
                  sampleCsv(prefs.data?.currency ?? "TWD", t("sampleRow").split("|")),
                  "items-sample.csv",
                )
              }
            >
              {t("downloadSample")}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              aria-label={t("selectCsvImport")}
              tabIndex={-1}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleImport(f)
              }}
            />
          </div>

          {summary ? (
            <div role="status" className="space-y-2 text-sm">
              <p className="tabular-nums">
                {t("summary.line", {
                  total: summary.total_rows,
                  created: summary.created_count,
                  failed: summary.errors.length,
                })}
              </p>
              {summary.errors.length > 0 ? (
                <ul className="space-y-0.5 text-destructive">
                  {summary.errors.slice(0, 10).map((e: { row: number; reason: string }) => (
                    <li key={`${e.row}-${e.reason}`} className="[overflow-wrap:anywhere]">
                      {t("summary.errorRow", { row: e.row, reason: e.reason })}
                    </li>
                  ))}
                  {summary.errors.length > 10 ? (
                    <li className="text-muted-foreground">
                      {t("summary.moreErrors", { count: summary.errors.length - 10 })}
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </div>
          ) : null}
        </SettingsSection>
      </EditableOnly>
    </>
  )
}
