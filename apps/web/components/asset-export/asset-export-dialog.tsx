"use client"

import { useEffect, useId, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { LocationSelect } from "@/components/locations/location-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DEFAULT_ASSET_EXPORT_FILTERS,
  getAssetInventoryFile,
  getAssetInventorySummary,
  isValidMinValue,
  saveBlob,
  type AssetExportFilters,
  type AssetExportFormat,
  type AssetExportScope,
} from "@/lib/api/asset-export"
import { isApiError } from "@/lib/api/client"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatCurrency } from "@/lib/format/currency"
import { useCategories } from "@/lib/hooks/use-categories"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** 輸入金額時延後查詢，避免每個按鍵都打一次 API。 */
function useSettled<T>(value: T, delay = 350): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

/** Phase 58：財產清冊匯出對話框（篩選、預覽件數與合計、下載 PDF／CSV）。 */
export function AssetExportDialog({ open, onOpenChange }: Props) {
  const t = useTranslations("assetExport")
  const locale = useLocale()
  const token = useAccessToken()
  const id = useId()
  const categories = useCategories()
  const [filters, setFilters] = useState<AssetExportFilters>(DEFAULT_ASSET_EXPORT_FILTERS)
  const [pending, setPending] = useState<AssetExportFormat | null>(null)
  const [failure, setFailure] = useState<"failed" | "busy" | null>(null)

  const minValueValid = isValidMinValue(filters.minValue)
  const settledMinValue = useSettled(filters.minValue)
  const queryFilters: AssetExportFilters = {
    ...filters,
    minValue: isValidMinValue(settledMinValue) ? settledMinValue.trim() : "",
  }
  const summary = useQuery({
    queryKey: ["asset-inventory", "summary", queryFilters],
    queryFn: () => getAssetInventorySummary(queryFilters, token),
    enabled: open && token !== null && minValueValid,
  })

  const flatCategories: Array<{ id: number; label: string }> = []
  const walk = (nodes: typeof categories.data, depth = 0) => {
    for (const node of nodes ?? []) {
      flatCategories.push({ id: node.id, label: `${"— ".repeat(depth)}${node.name}` })
      walk(node.children ?? [], depth + 1)
    }
  }
  walk(categories.data)

  const patch = (next: Partial<AssetExportFilters>) => {
    setFilters((current) => ({ ...current, ...next }))
    setFailure(null)
  }

  async function download(format: AssetExportFormat) {
    if (!minValueValid || pending) return
    setPending(format)
    setFailure(null)
    try {
      const file = await getAssetInventoryFile(format, filters, locale, token)
      saveBlob(file.blob, file.filename)
      toast.success(
        file.listedCount < file.itemCount
          ? t("partial", { filename: file.filename, listed: file.listedCount, total: file.itemCount })
          : t("done", { filename: file.filename }),
      )
    } catch (error) {
      setFailure(isApiError(error) && error.status === 503 ? "busy" : "failed")
    } finally {
      setPending(null)
    }
  }

  const data = summary.data
  const empty = data?.item_count === 0
  const canDownload = minValueValid && pending === null && !empty

  return (
    <Dialog open={open} onOpenChange={(next) => (pending ? undefined : onOpenChange(next))}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("dialogTitle")}</DialogTitle>
          <DialogDescription>{t("dialogDescription")}</DialogDescription>
        </DialogHeader>

        <fieldset disabled={pending !== null} className="min-w-0 space-y-4 text-sm">
          <div className="space-y-2">
            <Label id={`${id}-scope`}>{t("scope.label")}</Label>
            <RadioGroup
              aria-labelledby={`${id}-scope`}
              value={filters.scope}
              onValueChange={(value) => patch({ scope: value as AssetExportScope })}
            >
              {(["mine", "visible"] as const).map((scope) => (
                <div key={scope} className="flex min-h-11 items-start gap-3">
                  <RadioGroupItem
                    id={`${id}-scope-${scope}`}
                    value={scope}
                    className="mt-1"
                    aria-describedby={`${id}-scope-${scope}-hint`}
                  />
                  <div className="min-w-0 space-y-0.5">
                    <Label htmlFor={`${id}-scope-${scope}`} className="font-medium">
                      {t(`scope.${scope}`)}
                    </Label>
                    <p id={`${id}-scope-${scope}-hint`} className="text-muted-foreground">
                      {t(`scope.${scope}Hint`)}
                    </p>
                  </div>
                </div>
              ))}
            </RadioGroup>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-category`}>{t("category")}</Label>
              <Select
                value={filters.categoryId?.toString() ?? "all"}
                onValueChange={(value) =>
                  patch({ categoryId: value === "all" ? null : Number(value) })
                }
              >
                <SelectTrigger id={`${id}-category`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("allCategories")}</SelectItem>
                  {flatCategories.map((category) => (
                    <SelectItem key={category.id} value={String(category.id)}>
                      {category.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label>{t("location")}</Label>
              <LocationSelect
                noneText={t("allLocations")}
                value={filters.locationId}
                onChange={(locationId) => patch({ locationId })}
                label={t("location")}
                testId="asset-export-location"
              />
              <p className="text-xs text-muted-foreground">{t("locationHint")}</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${id}-min`}>{t("minValue")}</Label>
            <Input
              id={`${id}-min`}
              inputMode="decimal"
              autoComplete="off"
              className="max-w-48"
              value={filters.minValue}
              aria-invalid={!minValueValid}
              aria-describedby={`${id}-min-hint`}
              onChange={(event) => patch({ minValue: event.target.value })}
            />
            <p
              id={`${id}-min-hint`}
              role={minValueValid ? undefined : "alert"}
              className={minValueValid ? "text-xs text-muted-foreground" : "text-xs text-destructive"}
            >
              {minValueValid ? t("minValueHint") : t("minValueInvalid")}
            </p>
          </div>

          <label className="flex min-h-11 items-center gap-3">
            <Checkbox
              checked={filters.withAssetFile}
              onCheckedChange={(checked) => patch({ withAssetFile: checked === true })}
            />
            {t("withAssetFile")}
          </label>
        </fieldset>

        <section
          aria-labelledby={`${id}-preview`}
          className="min-h-24 space-y-1 rounded-md border bg-muted/30 p-3 text-sm"
        >
          <h3 id={`${id}-preview`} className="font-medium">
            {t("preview.heading")}
          </h3>
          {!minValueValid ? (
            <p className="text-muted-foreground">{t("minValueInvalid")}</p>
          ) : summary.isError ? (
            <div className="space-y-2">
              <p role="alert" className="text-destructive">
                {t("preview.error")}
              </p>
              <Button size="sm" variant="outline" onClick={() => void summary.refetch()}>
                {t("preview.retry")}
              </Button>
            </div>
          ) : !data ? (
            <p role="status" className="text-muted-foreground">
              {t("preview.loading")}
            </p>
          ) : empty ? (
            <p role="status">{t("preview.empty")}</p>
          ) : (
            <div role="status" aria-busy={summary.isFetching} className="space-y-1">
              <p className="tabular-nums">
                <strong>{t("preview.count", { count: data.item_count })}</strong>
                {" · "}
                {t("preview.total", {
                  value: formatCurrency(data.total_value, data.currency, locale),
                })}
              </p>
              {data.unpriced_items > 0 ? (
                <p className="text-muted-foreground">
                  {t("preview.unpriced", { count: data.unpriced_items })}
                </p>
              ) : null}
              {data.hidden_value_items > 0 ? (
                <p className="text-muted-foreground">
                  {t("preview.hidden", { count: data.hidden_value_items })}
                </p>
              ) : null}
              {data.item_count > data.pdf_limit ? (
                <p>{t("preview.overLimit", { limit: data.pdf_limit, csvLimit: data.csv_limit })}</p>
              ) : null}
              {data.item_count > data.photo_limit ? (
                <p className="text-muted-foreground">
                  {t("preview.photoLimit", { limit: data.photo_limit })}
                </p>
              ) : null}
            </div>
          )}
        </section>

        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {t(failure)}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("auditNote")}</p>

        <DialogFooter>
          <Button variant="outline" disabled={!canDownload} onClick={() => void download("csv")}>
            {pending === "csv" ? t("preparingCsv") : t("downloadCsv")}
          </Button>
          <Button disabled={!canDownload} onClick={() => void download("pdf")}>
            {pending === "pdf" ? t("preparingPdf") : t("downloadPdf")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
