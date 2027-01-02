"use client"

import { useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import type { BackupImportMode, BackupImportResult } from "@/lib/api/backup"
import { downloadBackup, importBackup } from "@/lib/api/backup"
import { getApiErrorDetail } from "@/lib/api/client"
import { parseApiError } from "@/lib/api/errors"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { EditableOnly } from "@/components/common/editable-only"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

const MAX_ERRORS_SHOWN = 5

/**
 * 取代模式的「沿用」＝家人還在用、所以沒有清掉的列。標籤與倉庫不列入：
 * 它們的沿用數也包含同名的重複引用，加進去會多算。
 */
const KEPT_ON_REPLACE = new Set(["categories", "locations", "custom_fields", "groups_owned"])

export function BackupPanel() {
  const t = useTranslations()
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const describe = useApiErrorMessage()
  const fileRef = useRef<HTMLInputElement>(null)

  const [exporting, setExporting] = useState(false)

  const [file, setFile] = useState<File | null>(null)
  const [mode, setMode] = useState<BackupImportMode>("create_only")
  const [dryRunResult, setDryRunResult] = useState<BackupImportResult | null>(null)
  const [confirmText, setConfirmText] = useState("")
  const [busy, setBusy] = useState(false)
  const [hardError, setHardError] = useState<string | null>(null)
  const [result, setResult] = useState<BackupImportResult | null>(null)
  const [importError, setImportError] = useState<string | null>(null)

  async function handleExport() {
    setExporting(true)
    try {
      await downloadBackup(token)
      toast.success(t("settings.backup.export.toast.done"))
    } catch (error) {
      toast.error(describe(error, t("settings.backup.export.toast.failed")))
    } finally {
      setExporting(false)
    }
  }

  async function handleDownloadFirst() {
    try {
      await downloadBackup(token)
      toast.success(t("settings.backup.export.toast.done"))
    } catch (error) {
      toast.error(describe(error, t("settings.backup.export.toast.failed")))
    }
  }

  async function runDryRun(nextFile: File, nextMode: BackupImportMode) {
    setBusy(true)
    setHardError(null)
    setImportError(null)
    setDryRunResult(null)
    setResult(null)
    try {
      const result = await importBackup(
        nextFile,
        { mode: nextMode, dryRun: true },
        token,
      )
      setDryRunResult(result)
    } catch (err) {
      setHardError(getApiErrorDetail(err) ?? t("settings.backup.import.hardError"))
      toast.error(t("settings.backup.import.hardError"))
    } finally {
      setBusy(false)
    }
  }

  async function handlePick(picked: File) {
    setFile(picked)
    setConfirmText("")
    await runDryRun(picked, mode)
  }

  async function handleModeChange(nextValue: string) {
    const nextMode = nextValue as BackupImportMode
    setMode(nextMode)
    setConfirmText("")
    if (file) {
      await runDryRun(file, nextMode)
    }
  }

  async function handleConfirm() {
    if (!file || !dryRunResult) return
    setBusy(true)
    setImportError(null)
    setResult(null)
    try {
      const applied = await importBackup(
        file,
        {
          mode,
          dryRun: false,
          ...(mode === "replace" ? { confirm: confirmText } : {}),
        },
        token,
      )
      setResult(applied)
      if (applied.status !== "error") {
        await queryClient.invalidateQueries()
      }
    } catch (err) {
      if (parseApiError(err).code === "shared_data_changed") {
        // 預覽之後家人動了共用的東西，伺服器什麼都沒改：更新預覽，讓使用者看過再決定
        setConfirmText("")
        await runDryRun(file, mode)
        setImportError(t("settings.backup.import.sharedChanged"))
        return
      }
      setImportError(getApiErrorDetail(err) ?? t("settings.backup.import.importFailed"))
      toast.error(t("settings.backup.import.importFailed"))
    } finally {
      setBusy(false)
    }
  }

  async function handleRecheck() {
    if (!file) return
    await runDryRun(file, mode)
  }

  const replaceReady = mode !== "replace" || confirmText === "REPLACE"

  /** 摘要「匯入後」：create_only＝現有＋建立＋加後綴；replace＝建立＋加後綴＋保留的共用列。 */
  function afterImport(row: BackupImportResult["entities"][number]) {
    return mode === "replace"
      ? row.created + row.renamed + (KEPT_ON_REPLACE.has(row.entity) ? row.reused : 0)
      : row.existing + row.created + row.renamed
  }

  function entityLabel(entity: string) {
    return t(`settings.backup.entities.${entity}` as never)
  }

  function renderRowErrors(
    errors: BackupImportResult["errors"],
    errorsTotal: number,
  ) {
    if (errors.length === 0) return null
    return (
      <div className="space-y-1 text-sm">
        <p className="font-medium text-destructive">
          {t("settings.backup.import.errorsTitle")}
        </p>
        <ul className="space-y-0.5">
          {errors.slice(0, MAX_ERRORS_SHOWN).map((row, i) => (
            <li key={`${row.entity}-${row.index}-${i}`} className="text-xs [overflow-wrap:anywhere]">
              {t("settings.backup.import.errorRow", {
                entity: entityLabel(row.entity),
                // 伺服器從 0 起算；畫面用第幾筆
                index: row.index + 1,
                message: row.message,
              })}
            </li>
          ))}
        </ul>
        {errorsTotal > MAX_ERRORS_SHOWN ? (
          <p className="text-xs text-muted-foreground">
            {t("settings.backup.import.moreErrors", {
              count: errorsTotal - MAX_ERRORS_SHOWN,
            })}
          </p>
        ) : null}
      </div>
    )
  }

  const appliedCreated = result
    ? result.entities.reduce((acc, row) => acc + row.created + row.renamed, 0)
    : 0

  return (
    <div className="space-y-6">
      <SettingsSection
        id="backup-export-title"
        title={t("settings.backup.export.title")}
        description={t("settings.backup.export.description")}
      >
        <Button onClick={handleExport} disabled={exporting} aria-busy={exporting}>
          {t("settings.backup.export.download")}
        </Button>
      </SettingsSection>

      {/* 匯入為寫入操作：viewer 僅渲染匯出卡 */}
      <EditableOnly>
        <SettingsSection
          id="backup-import-title"
          title={t("settings.backup.import.title")}
          description={t("settings.backup.import.description")}
        >
        <div aria-busy={busy} className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              {t("settings.backup.import.selectFile")}
            </Button>
            {file ? (
              <span className="text-sm text-muted-foreground">{file.name}</span>
            ) : null}
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(e) => {
                const picked = e.target.files?.[0]
                if (picked) void handlePick(picked)
              }}
            />
          </div>

          <div className="space-y-2">
            <p id="backup-mode-label" className="text-sm font-medium">{t("settings.backup.import.modeLabel")}</p>
            <RadioGroup
              aria-labelledby="backup-mode-label"
              value={mode}
              onValueChange={(value) => {
                void handleModeChange(value)
              }}
              className="gap-0"
            >
              <div className="flex min-h-11 items-center gap-3">
                <RadioGroupItem value="create_only" id="backup-mode-create-only" />
                <Label htmlFor="backup-mode-create-only">
                  {t("settings.backup.import.modeCreateOnly")}
                </Label>
              </div>
              <div className="flex min-h-11 items-center gap-3">
                <RadioGroupItem value="replace" id="backup-mode-replace" />
                <Label htmlFor="backup-mode-replace">
                  {t("settings.backup.import.modeReplace")}
                </Label>
              </div>
            </RadioGroup>
          </div>

          {hardError ? (
            <p role="alert" className="text-sm text-destructive">
              {hardError}
            </p>
          ) : null}

          {busy ? (
            <p className="text-sm text-muted-foreground">
              {t("settings.backup.import.analyzing")}
            </p>
          ) : null}


          {dryRunResult ? (
            <div className="space-y-4">
              <h3 className="text-sm font-medium">{t("settings.backup.summary.title")}</h3>

              {dryRunResult.entities.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("settings.backup.import.emptySummary")}
                </p>
              ) : (
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("settings.backup.summary.entity")}</TableHead>
                        <TableHead className="text-right">
                          {t("settings.backup.summary.existing")}
                        </TableHead>
                        <TableHead className="text-right">
                          {t("settings.backup.summary.after")}
                        </TableHead>
                        <TableHead className="text-right">
                          {t("settings.backup.summary.created")}
                        </TableHead>
                        <TableHead className="text-right">
                          {t("settings.backup.summary.reused")}
                        </TableHead>
                        <TableHead className="text-right">
                          {t("settings.backup.summary.renamed")}
                        </TableHead>
                        <TableHead className="text-right">
                          {t("settings.backup.summary.skipped")}
                        </TableHead>
                        <TableHead className="text-right">
                          {t("settings.backup.summary.errors")}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dryRunResult.entities.map((row) => (
                        <TableRow key={row.entity}>
                          <TableCell>{entityLabel(row.entity)}</TableCell>
                          <TableCell className="text-right">{row.existing}</TableCell>
                          <TableCell className="text-right">{afterImport(row)}</TableCell>
                          <TableCell className="text-right">{row.created}</TableCell>
                          <TableCell className="text-right">{row.reused}</TableCell>
                          <TableCell className="text-right">{row.renamed}</TableCell>
                          <TableCell className="text-right">{row.skipped}</TableCell>
                          <TableCell
                            className={
                              row.errors > 0
                                ? "text-right font-medium text-destructive"
                                : "text-right"
                            }
                          >
                            {row.errors}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {dryRunResult.entities.length > 0 ? (
                <ul data-testid="backup-summary-cards" className="divide-y border-y md:hidden">
                  {dryRunResult.entities.map((row) => (
                    <li key={row.entity} className="py-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{entityLabel(row.entity)}</span>
                        <span className="text-muted-foreground">
                          {t("settings.backup.summary.mobileFlow", {
                            existing: row.existing,
                            after: afterImport(row),
                          })}
                        </span>
                      </div>
                      <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <div className="flex items-center justify-between gap-1">
                          <dt>{t("settings.backup.summary.created")}</dt>
                          <dd className="font-medium text-foreground">{row.created}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <dt>{t("settings.backup.summary.reused")}</dt>
                          <dd className="font-medium text-foreground">{row.reused}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <dt>{t("settings.backup.summary.renamed")}</dt>
                          <dd className="font-medium text-foreground">{row.renamed}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <dt>{t("settings.backup.summary.skipped")}</dt>
                          <dd className="font-medium text-foreground">{row.skipped}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <dt>{t("settings.backup.summary.errors")}</dt>
                          <dd
                            className={
                              row.errors > 0
                                ? "font-medium text-destructive"
                                : "font-medium text-foreground"
                            }
                          >
                            {row.errors}
                          </dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ul>
              ) : null}

              {dryRunResult.entities.length > 0 && mode === "replace" ? (
                <p className="text-xs text-muted-foreground">
                  {t("settings.backup.summary.replaceNote")}
                </p>
              ) : null}

              {dryRunResult.warnings.length > 0 ? (
                <div className="space-y-1 text-sm">
                  <p className="font-medium">
                    {t("settings.backup.import.warningsTitle")}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                    {dryRunResult.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {dryRunResult.reconciliation.length > 0 ? (
                <div className="space-y-1 text-sm">
                  <p className="font-medium text-warning">
                    {t("settings.backup.import.reconciliationTitle")}
                  </p>
                  <ul className="space-y-0.5">
                    {dryRunResult.reconciliation.map((row) => (
                      <li key={row.item_id}>
                        {t("settings.backup.import.reconciliationRow", {
                          name: row.name,
                          quantity: row.quantity,
                          batch_total: row.batch_total,
                        })}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {renderRowErrors(dryRunResult.errors, dryRunResult.errors_total)}

              {mode === "replace" ? (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-destructive">
                    {t("settings.backup.replace.warning", {
                      count: dryRunResult.deleted_total,
                    })}
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      void handleDownloadFirst()
                    }}
                  >
                    {t("settings.backup.replace.downloadFirst")}
                  </Button>
                </div>
              ) : null}

              <div className="space-y-2">
                {mode === "replace" ? (
                  <div className="space-y-1">
                    <Label htmlFor="backup-confirm">
                      {t("settings.backup.replace.confirmLabel")}
                    </Label>
                    <Input
                      id="backup-confirm"
                      value={confirmText}
                                            autoComplete="off"
                      onChange={(e) => setConfirmText(e.target.value)}
                      className="max-w-xs"
                    />
                  </div>
                ) : null}
                <Button
                  variant={mode === "replace" ? "destructive" : "default"}
                  disabled={busy || !replaceReady}
                  onClick={() => {
                    void handleConfirm()
                  }}
                >
                  {t(mode === "replace" ? "settings.backup.import.confirmReplace" : "settings.backup.import.confirm")}
                </Button>
              </div>

              {importError ? (
                <p role="alert" className="text-sm text-destructive">
                  {importError}
                </p>
              ) : null}

              {result ? (
                <div
                  role="status"
                  data-status={result.status}
                  className={`space-y-2 ${
                    result.status === "ok"
                      ? "text-success"
                      : result.status === "partial"
                        ? "text-warning"
                        : "text-destructive"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {result.status === "ok" ? (
                      <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
                    ) : result.status === "partial" ? (
                      <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                    ) : (
                      <XCircle aria-hidden="true" className="size-4 shrink-0" />
                    )}
                    <p className="text-sm font-medium">
                      {result.status === "ok"
                        ? t("settings.backup.result.ok", {
                            created: appliedCreated,
                            deleted: result.deleted_total,
                          })
                        : result.status === "partial"
                          ? t("settings.backup.result.partial", {
                              created: appliedCreated,
                              deleted: result.deleted_total,
                              errors: result.errors_total,
                            })
                          : t("settings.backup.result.error")}
                    </p>
                  </div>
                  {result.status !== "error" ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        void handleRecheck()
                      }}
                    >
                      {t("settings.backup.result.recheck")}
                    </Button>
                  ) : null}
                  {renderRowErrors(result.errors, result.errors_total)}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        </SettingsSection>
      </EditableOnly>
    </div>
  )
}
