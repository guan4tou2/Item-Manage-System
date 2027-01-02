"use client"

import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { ChevronDown } from "lucide-react"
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

const MAX_ERRORS_SHOWN = 20
const MAX_SKIPPED_SHOWN = 50

/** 略過的總列數；伺服器可能只列出前幾筆，所以和 `skipped_existing` 取大的。 */
function skippedCount(result: BulkImportSummary): number {
  return Math.max(result.skipped_existing ?? 0, result.skipped_rows?.length ?? 0)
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
  const chooseRef = useRef<HTMLButtonElement>(null)
  const previewRef = useRef<HTMLHeadingElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const [exporting, setExporting] = useState(false)
  const [busy, setBusy] = useState<"checking" | "importing" | null>(null)
  /** 檢查過、等使用者確認的檔案。 */
  const [preview, setPreview] = useState<{ file: File; result: BulkImportSummary } | null>(null)
  const [summary, setSummary] = useState<BulkImportSummary | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const currency = prefs.data?.currency ?? "TWD"

  // 選檔與確認之後畫面換了一段：焦點跟過去，鍵盤與讀屏使用者才知道結果
  useEffect(() => {
    if (preview) previewRef.current?.focus()
  }, [preview])
  useEffect(() => {
    if (summary) resultRef.current?.focus()
  }, [summary])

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

  function finish(result: BulkImportSummary) {
    setPreview(null)
    setSummary(result)
    if (result.created_count > 0) {
      toast.success(t("toast.imported", { count: result.created_count }))
      // 匯入也會順帶建立分類、位置與標籤
      for (const key of ["items", "stats", "categories", "locations", "tags"]) {
        void qc.invalidateQueries({ queryKey: [key] })
      }
    } else if (result.errors.length > 0) {
      toast.error(t("toast.importFailedWithErrors"))
    }
  }

  /** 選好檔案先檢查，不寫入任何資料；確認後才匯入（N-01）。 */
  async function handlePick(file: File) {
    setBusy("checking")
    setPreview(null)
    setSummary(null)
    setUnconfirmed(false)
    setImportError(null)
    try {
      const result = await importItemsCsv(file, token, { dryRun: true })
      if (result.would_create === undefined) {
        // 不認得 dry_run 的舊伺服器已經寫入了：照實說，不再給一次匯入的機會
        setUnconfirmed(result.created_count > 0)
        finish(result)
      } else {
        setPreview({ file, result })
      }
    } catch (error) {
      // 檔案層級的拒絕（太大、不是 CSV、空檔）帶著伺服器說的上限與格式
      setImportError(uploadRejected(error) ?? describe(error, t("toast.checkFailed")))
    } finally {
      setBusy(null)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  async function handleConfirm() {
    if (!preview) return
    setBusy("importing")
    setImportError(null)
    try {
      finish(await importItemsCsv(preview.file, token))
    } catch (error) {
      // 預覽留著，可以直接再按一次
      setImportError(uploadRejected(error) ?? describe(error, t("toast.importFailed")))
    } finally {
      setBusy(null)
    }
  }

  function handleCancel() {
    setPreview(null)
    setImportError(null)
    chooseRef.current?.focus()
  }

  function errorList(errors: CsvRowError[]) {
    return (
      <ul aria-label={t("summary.errorsLabel")} className="space-y-0.5 text-destructive">
        {errors.slice(0, MAX_ERRORS_SHOWN).map((e, index) => (
          <li key={`${e.row}-${index}`} className="[overflow-wrap:anywhere]">
            {errorText(e)}
          </li>
        ))}
        {errors.length > MAX_ERRORS_SHOWN ? (
          <li className="text-muted-foreground">
            {t("summary.moreErrors", { count: errors.length - MAX_ERRORS_SHOWN })}
          </li>
        ) : null}
      </ul>
    )
  }

  function skippedList(result: BulkImportSummary) {
    const count = skippedCount(result)
    if (count === 0) return null
    const rows = (result.skipped_rows ?? []).slice(0, MAX_SKIPPED_SHOWN)
    const sentence = t("preview.skipped", { count })
    if (rows.length === 0) return <p>{sentence}</p>
    return (
      <details className="group" open={rows.length <= 5}>
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
          {sentence}
        </summary>
        <ul aria-label={t("preview.skippedLabel")} className="space-y-0.5 pb-2 pl-6 text-muted-foreground">
          {rows.map((entry) => (
            <li key={entry.row} className="[overflow-wrap:anywhere]">
              {t(entry.code === "not_yours" ? "preview.skippedRow.not_yours" : "preview.skippedRow.already_exists", {
                row: entry.row,
                name: entry.name,
              })}
            </li>
          ))}
          {count > rows.length ? <li>{t("preview.skippedMore", { count: count - rows.length })}</li> : null}
        </ul>
      </details>
    )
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

  const toCreate = preview?.result.would_create ?? 0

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
            <Button
              ref={chooseRef}
              variant={preview ? "outline" : "default"}
              onClick={() => fileRef.current?.click()}
              disabled={busy !== null}
              aria-busy={busy === "checking"}
            >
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
                if (f) void handlePick(f)
              }}
            />
          </div>

          {busy ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t(`preview.${busy}`)}
            </p>
          ) : null}

          {preview ? (
            <section aria-labelledby="csv-preview-title" className="space-y-3 border-t pt-4 text-sm">
              <h3
                id="csv-preview-title"
                ref={previewRef}
                tabIndex={-1}
                className="text-sm font-semibold outline-hidden [overflow-wrap:anywhere]"
              >
                {t("preview.title")}
                <span className="block font-normal text-muted-foreground">{preview.file.name}</span>
              </h3>
              <p className="tabular-nums">
                {toCreate > 0 ? t("preview.create", { count: toCreate }) : t("preview.nothing")}
              </p>
              {toCreate > 0 && inFamily ? <p>{t("preview.sharing")}</p> : null}
              {skippedList(preview.result)}
              {preview.result.errors.length > 0 ? (
                <div className="space-y-1">
                  <p>{t("preview.errors", { count: preview.result.errors.length })}</p>
                  {errorList(preview.result.errors as CsvRowError[])}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={handleCancel} disabled={busy !== null}>
                  {t(toCreate > 0 ? "preview.cancel" : "preview.close")}
                </Button>
                {toCreate > 0 ? (
                  <Button onClick={() => void handleConfirm()} disabled={busy !== null} aria-busy={busy === "importing"}>
                    {t("preview.confirm", { count: toCreate })}
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}

          {importError ? (
            <p role="alert" className="text-sm text-destructive">
              {importError}
            </p>
          ) : null}

          {summary ? (
            <div ref={resultRef} role="status" tabIndex={-1} className="space-y-2 text-sm outline-hidden">
              {unconfirmed ? <p>{t("summary.noPreview")}</p> : null}
              <p className="tabular-nums">
                {t("summary.line", {
                  total: summary.total_rows,
                  created: summary.created_count,
                  skipped: skippedCount(summary),
                  failed: summary.errors.length,
                })}
              </p>
              {summary.errors.length > 0 ? (
                <>
                  {errorList(summary.errors as CsvRowError[])}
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
