"use client"

import { Fragment, useEffect, useMemo, useState } from "react"
import { Download } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"

import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { exportAuditLogs, type AuditFilters, type AuditLogRead } from "@/lib/api/audit"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatDateTime } from "@/lib/format/date"
import { AUDIT_PAGE_SIZE, useAuditLogs } from "@/lib/hooks/use-audit-logs"

const ALL = "all"
const SEARCH_DEBOUNCE_MS = 300

/** 使用者選的當地日期 → 當日 00:00（UTC ISO）。 */
function localDayStartIso(value: string): string | undefined {
  if (!value) return undefined
  return new Date(`${value}T00:00:00`).toISOString()
}

/** 使用者選的當地日期 → 隔日 00:00（UTC ISO，含頭不含尾）。 */
function localDayEndIso(value: string): string | undefined {
  if (!value) return undefined
  const date = new Date(`${value}T00:00:00`)
  date.setDate(date.getDate() + 1)
  return date.toISOString()
}

function userLabel(row: AuditLogRead): string {
  if (row.user_email) return row.user_email
  if (row.user_id) return row.user_id.slice(0, 8)
  return "—"
}

export function AuditLogPanel() {
  const t = useTranslations()
  const locale = useLocale()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const formatTime = (value: string) => formatDateTime(value, locale)
  /** 伺服器記的是代碼；目錄裡沒有的（新版伺服器）也說明它是一個動作，並保留代碼可供查詢。 */
  const actionLabel = (code: string) => {
    const key = `settings.audit.actions.${code}` as never
    return t.has(key) ? t(key) : t("settings.audit.otherAction", { code })
  }
  const resourceTypeLabel = (code: string) => {
    const key = `settings.audit.resources.${code}` as never
    return t.has(key) ? t(key) : t("settings.audit.otherResource", { code })
  }
  const resourceLabel = (row: AuditLogRead) =>
    row.resource_id
      ? `${resourceTypeLabel(row.resource_type)} / ${row.resource_id.slice(0, 8)}`
      : resourceTypeLabel(row.resource_type)

  const [query, setQuery] = useState("")
  const [keyword, setKeyword] = useState("")
  const [action, setAction] = useState(ALL)
  const [resourceType, setResourceType] = useState(ALL)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [offset, setOffset] = useState(0)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  // 關鍵字 debounce；關鍵字真的變了才把頁碼歸零，避免「第 3 頁 + 新關鍵字」的空白頁。
  // 沒變時不排計時器：否則載入後 300ms 內按「下一頁」會被這個計時器拉回第 1 頁。
  useEffect(() => {
    const next = query.trim()
    if (next === keyword) return
    const timer = setTimeout(() => {
      setKeyword(next)
      setOffset(0)
      setExpandedId(null)
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query, keyword])

  const filters = useMemo<AuditFilters>(
    () => ({
      action: action === ALL ? undefined : action,
      resource_type: resourceType === ALL ? undefined : resourceType,
      q: keyword === "" ? undefined : keyword,
      created_from: localDayStartIso(from),
      created_to: localDayEndIso(to),
    }),
    [action, resourceType, keyword, from, to],
  )

  const page = useMemo(() => ({ limit: AUDIT_PAGE_SIZE, offset }), [offset])
  const logs = useAuditLogs(filters, page)

  const rows = logs.data?.items ?? []
  const total = logs.data?.total ?? 0
  const facets = logs.data?.facets
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE))
  const pageNumber = Math.floor(offset / AUDIT_PAGE_SIZE) + 1
  const hasFilters =
    keyword !== "" ||
    action !== ALL ||
    resourceType !== ALL ||
    from !== "" ||
    to !== ""

  function pickAction(value: string) {
    setAction(value)
    setOffset(0)
    setExpandedId(null)
  }

  function pickResourceType(value: string) {
    setResourceType(value)
    setOffset(0)
    setExpandedId(null)
  }

  function pickFrom(value: string) {
    setFrom(value)
    setOffset(0)
  }

  function pickTo(value: string) {
    setTo(value)
    setOffset(0)
  }

  function clearFilters() {
    setQuery("")
    setKeyword("")
    setAction(ALL)
    setResourceType(ALL)
    setFrom("")
    setTo("")
    setOffset(0)
    setExpandedId(null)
  }

  async function handleExport() {
    setExporting(true)
    setExportError(null)
    try {
      const { blob, filename } = await exportAuditLogs(filters, token)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
    } catch (error) {
      setExportError(describe(error, t("settings.audit.exportFailed")))
    } finally {
      setExporting(false)
    }
  }

  // 目前篩選值不在 facets（例如超過前 50 名）時仍要能顯示
  const actionOptions = useMemo(() => {
    const options = [...(facets?.actions ?? [])]
    if (action !== ALL && !options.some((item) => item.value === action)) {
      options.push({ value: action, count: 0 })
    }
    return options
  }, [facets, action])
  const resourceOptions = useMemo(() => {
    const options = [...(facets?.resource_types ?? [])]
    if (
      resourceType !== ALL &&
      !options.some((item) => item.value === resourceType)
    ) {
      options.push({ value: resourceType, count: 0 })
    }
    return options
  }, [facets, resourceType])

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="space-y-1.5 lg:col-span-2">
          <Label htmlFor="audit-search">{t("settings.audit.search")}</Label>
          <Input
            id="audit-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("settings.audit.searchPlaceholder")}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="audit-action">{t("settings.audit.action")}</Label>
          <Select value={action} onValueChange={pickAction}>
            <SelectTrigger id="audit-action" aria-label={t("settings.audit.action")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("settings.audit.allActions")}</SelectItem>
              {actionOptions.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {actionLabel(item.value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="audit-resource">{t("settings.audit.resourceType")}</Label>
          <Select value={resourceType} onValueChange={pickResourceType}>
            <SelectTrigger
              id="audit-resource"
              aria-label={t("settings.audit.resourceType")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>
                {t("settings.audit.allResourceTypes")}
              </SelectItem>
              {resourceOptions.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {resourceTypeLabel(item.value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="audit-from">{t("settings.audit.from")}</Label>
          <Input
            id="audit-from"
            type="date"
            value={from}
            onChange={(event) => pickFrom(event.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="audit-to">{t("settings.audit.to")}</Label>
          <Input
            id="audit-to"
            type="date"
            value={to}
            onChange={(event) => pickTo(event.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm tabular-nums text-muted-foreground">
          {t("settings.audit.total", { count: total })}
        </span>
        <span aria-hidden className="text-muted-foreground">
          ·
        </span>
        <span className="text-sm tabular-nums text-muted-foreground">
          {t("settings.audit.page", { page: pageNumber, pages })}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={clearFilters}
            disabled={!hasFilters}
          >
            {t("settings.audit.clear")}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleExport()}
            aria-busy={exporting}
            disabled={exporting || total === 0}
          >
            <Download aria-hidden />
            {t("settings.audit.export")}
          </Button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-sm text-destructive">
          {exportError}
        </p>
      )}

      {logs.isError ? (
        <BlockError
          message={t("settings.audit.loadFailed")}
          onRetry={() => void logs.refetch()}
          retrying={logs.isFetching}
        />
      ) : logs.isLoading ? (
        <BlockLoading rows={5} label={t("settings.audit.loading")} />
      ) : total === 0 ? (
        <BlockEmpty
          action={
            hasFilters ? (
              <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                {t("settings.audit.clear")}
              </Button>
            ) : undefined
          }
        >
          {hasFilters ? t("settings.audit.noMatches") : t("settings.audit.empty")}
        </BlockEmpty>
      ) : (
        <>
          <div data-testid="audit-table" className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("settings.audit.colTime")}</TableHead>
                  <TableHead>{t("settings.audit.colUser")}</TableHead>
                  <TableHead>{t("settings.audit.colAction")}</TableHead>
                  <TableHead>{t("settings.audit.colResource")}</TableHead>
                  <TableHead>{t("settings.audit.colMeta")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <Fragment key={row.id}>
                    <TableRow>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums">
                        {formatTime(row.created_at)}
                      </TableCell>
                      <TableCell className="text-xs">{userLabel(row)}</TableCell>
                      <TableCell className="text-sm" title={row.action}>
                        {actionLabel(row.action)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {resourceLabel(row)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {row.meta ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-expanded={expandedId === row.id}
                            onClick={() =>
                              setExpandedId(
                                expandedId === row.id ? null : row.id,
                              )
                            }
                          >
                            {expandedId === row.id
                              ? t("settings.audit.hideDetails")
                              : t("settings.audit.details")}
                          </Button>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                    </TableRow>
                    {expandedId === row.id && (
                      <TableRow>
                        <TableCell colSpan={5}>
                          <pre
                            data-testid="audit-meta-json"
                            className="max-h-64 overflow-auto rounded-sm bg-muted p-3 text-xs"
                          >
                            {JSON.stringify(row.meta, null, 2)}
                          </pre>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul role="list" className="divide-y border-y md:hidden">
            {rows.map((row) => (
              <li
                key={row.id}
                data-testid="audit-card"
                className="py-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 text-sm font-medium" title={row.action}>{actionLabel(row.action)}</span>
                  <time dateTime={row.created_at} className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                    {formatTime(row.created_at)}
                  </time>
                </div>
                <p className="mt-1 text-sm">{userLabel(row)}</p>
                <p className="text-xs text-muted-foreground">
                  {resourceLabel(row)}
                </p>
                {row.meta && (
                  <details>
                    <summary className="flex min-h-11 cursor-pointer items-center text-xs text-muted-foreground">
                      {t("settings.audit.colMeta")}
                    </summary>
                    <pre className="mt-1 max-h-40 overflow-auto rounded-sm bg-muted p-2 text-xs">
                      {JSON.stringify(row.meta, null, 2)}
                    </pre>
                  </details>
                )}
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOffset(Math.max(0, offset - AUDIT_PAGE_SIZE))}
              disabled={offset === 0}
            >
              {t("settings.audit.prev")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOffset(offset + AUDIT_PAGE_SIZE)}
              disabled={offset + AUDIT_PAGE_SIZE >= total}
            >
              {t("settings.audit.next")}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
