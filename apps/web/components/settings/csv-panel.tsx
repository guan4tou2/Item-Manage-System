"use client"

import { useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import type { BulkImportSummary } from "@/lib/api/items-bulk"
import { csvLanguage, downloadItemsCsv, fetchImportTemplate, importItemsCsv } from "@/lib/api/items-bulk"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useUploadErrorMessage } from "@/lib/api/use-upload-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useFamilyScope } from "@/lib/hooks/use-family-scope"
import { usePreferences } from "@/lib/preferences/use-preferences"
import { EditableOnly } from "@/components/common/editable-only"
import { classifyCsvError, type CsvRowError } from "@/components/settings/csv-errors"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"

/**
 * 匯入範本的欄位，順序與 `GET /api/items/import-template.csv` 相同（`csv_service.TEMPLATE_COLUMNS`）：
 * 匯出欄位去掉唯讀的 id、owner、建立／更新時間，所以匯出的檔案可以原樣匯回。只有 name 必填。
 */
export const IMPORT_COLUMNS = [
  "name",
  "description",
  "barcode",
  "quantity",
  "min_quantity",
  "cost",
  "currency",
  "category_name",
  "location_path",
  "warehouse_name",
  "tag_names",
  "notes",
  "is_favorite",
  "unit",
  "expiry_date",
] as const

/**
 * 範例檔：欄名列加一列示範，幣別用帳號的幣別，避免一匯入就因幣別不符被拒。
 * `header` 是伺服器範本的標題列（跟著介面語言）；拿不到或欄數對不上時用英文欄名。
 */
export function sampleCsv(currency: string, example: readonly string[], header?: string): string {
  const row = example.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell))
  row[IMPORT_COLUMNS.indexOf("currency")] = currency
  const names = header?.replace("\uFEFF", "").trim()
  const first = names && names.split(",").length === IMPORT_COLUMNS.length ? names : IMPORT_COLUMNS.join(",")
  // BOM 讓 Excel 以 UTF-8 開啟
  return `\uFEFF${first}\r\n${row.join(",")}\r\n`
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
  const uploadRejected = useUploadErrorMessage()
  const lang = csvLanguage(useLocale())
  const scope = useFamilyScope()
  const inFamily = Boolean(scope.memberOf || scope.owned)
  const [includeFamily, setIncludeFamily] = useState(false)
  const prefs = usePreferences()
  const fileRef = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [summary, setSummary] = useState<BulkImportSummary | null>(null)
  const currency = prefs.data?.currency ?? "TWD"

  /** 逐列錯誤：用分類後的文案，不顯示伺服器原文。 */
  function errorText(error: CsvRowError) {
    const view = classifyCsvError(error)
    const column =
      view.field && t.has(`columns.${view.field}` as never)
        ? t(`columns.${view.field}` as never)
        : (view.field ?? t("columns.integerEither"))
    let message: string
    if (view.kind === "currency") {
      message = view.value && view.expected
        ? t("errors.currency", { value: view.value, expected: view.expected })
        : t("errors.currencyUnknown", { expected: currency })
    } else if (view.kind === "integer") {
      message = view.value !== undefined ? t("errors.integer", { column, value: view.value }) : t("errors.integerNoValue", { column })
    } else if (view.kind === "negative" || view.kind === "tooLarge") message = t(`errors.${view.kind}`, { column })
    else if (view.kind === "tooLong" || view.kind === "date" || view.kind === "boolean") {
      message = view.value ? t(`errors.${view.kind}`, { column, value: view.value }) : t("errors.genericField", { column })
    } else if (view.kind === "tooManyRows") {
      message = view.value ? t("errors.tooManyRows", { max: Number(view.value) }) : t("errors.tooManyRowsUnknown")
    } else if (view.kind === "generic") message = view.field ? t("errors.genericField", { column }) : t("errors.generic")
    else message = t(`errors.${view.kind}`)
    return view.fileLevel ? message : t("summary.errorRow", { row: error.row, reason: message })
  }

  async function handleExport() {
    setExporting(true)
    try {
      // 欄名跟著介面語言；勾選時連家人共用的物品一起匯出
      await downloadItemsCsv(token, { lang, scope: inFamily && includeFamily ? "visible" : "mine" })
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
      // 檔案層級的拒絕（太大、不是 CSV、空檔）帶著伺服器說的上限與格式
      toast.error(uploadRejected(error) ?? describe(error, t("toast.importFailed")))
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  /** 範例檔的欄名列用伺服器的匯入範本，和匯出檔一致；拿不到時用內建的英文欄名。 */
  async function handleSample() {
    let header: string | undefined
    try {
      header = await fetchImportTemplate(token, lang)
    } catch {
      header = undefined
    }
    saveText(sampleCsv(currency, t("sampleRow").split("|"), header), "items-sample.csv")
  }

  return (
    <>
      <SettingsSection id="csv-export-title" title={t("exportTitle")} description={t("exportDescription")}>
        {inFamily ? (
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id="csv-include-family"
              checked={includeFamily}
              onCheckedChange={(checked) => setIncludeFamily(checked === true)}
            />
            <Label htmlFor="csv-include-family" className="font-normal">
              {t("includeFamily")}
            </Label>
          </div>
        ) : null}
        <Button variant="outline" onClick={() => void handleExport()} disabled={exporting} aria-busy={exporting}>
          {t("downloadCsv")}
        </Button>
      </SettingsSection>

      {/* 匯入為寫入操作：viewer 不渲染（匯出維持可用） */}
      <EditableOnly>
        <SettingsSection id="csv-import-title" title={t("importTitle")}>
          <div className="max-w-measure space-y-1 text-sm">
            <p id="csv-requirements-title">{t("requirements.title")}</p>
            <ul aria-labelledby="csv-requirements-title" className="list-disc space-y-0.5 pl-5 text-muted-foreground">
              <li>{t("requirements.format")}</li>
              <li>{t("requirements.name")}</li>
              <li>{t("requirements.numbers")}</li>
              <li>{t("requirements.currency", { currency })}</li>
              <li>{t("requirements.optional")}</li>
            </ul>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => fileRef.current?.click()} disabled={importing} aria-busy={importing}>
              {t("selectCsvImport")}
            </Button>
            <Button
              variant="outline"
              onClick={() => void handleSample()}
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
                <>
                  <ul aria-label={t("summary.errorsLabel")} className="space-y-0.5 text-destructive">
                    {(summary.errors as CsvRowError[]).slice(0, 20).map((e, index) => (
                      <li key={`${e.row}-${index}`} className="[overflow-wrap:anywhere]">
                        {errorText(e)}
                      </li>
                    ))}
                    {summary.errors.length > 20 ? (
                      <li className="text-muted-foreground">
                        {t("summary.moreErrors", { count: summary.errors.length - 20 })}
                      </li>
                    ) : null}
                  </ul>
                  {summary.created_count > 0 ? <p className="text-muted-foreground">{t("summary.fixHint")}</p> : null}
                </>
              ) : null}
            </div>
          ) : null}
        </SettingsSection>
      </EditableOnly>
    </>
  )
}
