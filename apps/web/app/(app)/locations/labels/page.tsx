"use client"

import { BackLink } from "@/components/common/back-link"
import { BlockError, BlockLoading, QueryBlock } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { getBulkLocationLabelBundles } from "@/lib/api/location-labels"
import { listLocations } from "@/lib/api/locations"
import { useAccessToken } from "@/lib/auth/use-auth"

function idsFromQuery(queryString: string): number[] {
  const params = new URLSearchParams(queryString)
  return Array.from(
    new Set(
      params
        .getAll("ids")
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0),
    ),
  )
}

/**
 * 位置 QR 標籤列印頁（Phase 36）。
 *
 * - `?ids=1,2`：直接產生這些位置的標籤（由位置樹節點選單進入）
 * - 無 `ids`：列出全部位置供勾選（一次印多個櫃子／箱子）
 */
export default function LocationLabelsPage() {
  const t = useTranslations()
  const searchParams = useSearchParams()
  const token = useAccessToken()
  const urlIds = useMemo(
    () => idsFromQuery(searchParams.toString()),
    [searchParams],
  )
  const [picked, setPicked] = useState<number[]>([])

  const locations = useQuery({
    queryKey: ["locations", "labels"],
    queryFn: () => listLocations(token),
    enabled: token !== null && urlIds.length === 0,
    staleTime: 60_000,
  })

  // 有 ids → 用網址指定的；無 ids → 用勾選的
  const activeIds = urlIds.length > 0 ? urlIds : picked

  const labels = useQuery({
    queryKey: ["location-labels", activeIds],
    queryFn: () => getBulkLocationLabelBundles(activeIds, token),
    enabled: token !== null && activeIds.length > 0,
    staleTime: 60_000,
  })

  const [qrUrls, setQrUrls] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!labels.data) {
      setQrUrls({})
      return
    }
    const nextUrls: Record<string, string> = {}
    for (const bundle of labels.data.labels) {
      nextUrls[String(bundle.locationId)] = URL.createObjectURL(bundle.qrBlob)
    }
    setQrUrls(nextUrls)
    return () => {
      for (const url of Object.values(nextUrls)) URL.revokeObjectURL(url)
    }
  }, [labels.data])

  const toggle = (id: number, checked: boolean) => {
    setPicked((prev) =>
      checked ? [...prev, id] : prev.filter((value) => value !== id),
    )
  }

  const bundles = labels.data?.labels ?? []
  const skippedCount = labels.data?.skippedCount ?? 0
  const showPicker = urlIds.length === 0

  const all = locations.data ?? []

  return (
    <PageFrame className="print:space-y-0">
      <div className="space-y-4 print:hidden">
        <BackLink href="/locations">{t("nav.locations")}</BackLink>
        <PageHeading
          title={t("locations.labels.title")}
          description={
            bundles.length > 0 ? t("locations.labels.summary", { count: bundles.length }) : undefined
          }
        >
          <Button type="button" onClick={() => window.print()} disabled={bundles.length === 0}>
            {t("items.detail.print")}
          </Button>
        </PageHeading>
      </div>

      {showPicker ? (
        <section className="space-y-2 print:hidden" aria-labelledby="label-picker-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="label-picker-title" className="text-sm font-semibold">
              {t("locations.labels.pickerTitle")}
            </h2>
            {all.length > 0 ? (
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={picked.length === all.length}
                  onClick={() => setPicked(all.map((location) => location.id))}
                >
                  {t("locations.labels.selectAll")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={picked.length === 0}
                  onClick={() => setPicked([])}
                >
                  {t("locations.labels.clear")}
                </Button>
              </div>
            ) : null}
          </div>
          <QueryBlock
            query={locations}
            loadingRows={4}
            isEmpty={(data) => data.length === 0}
            empty={t("locations.labels.empty")}
            emptyAction={
              <Button asChild variant="outline" size="sm">
                <Link href="/locations">{t("locations.labels.goLocations")}</Link>
              </Button>
            }
          >
            {(data) => (
              <ul className="divide-y border-y">
                {data.map((location) => (
                  <li key={location.id}>
                    <label
                      htmlFor={`location-label-${location.id}`}
                      className="flex min-h-11 cursor-pointer items-center gap-3 px-1 text-sm hover:bg-muted/60"
                    >
                      <Checkbox
                        id={`location-label-${location.id}`}
                        checked={picked.includes(location.id)}
                        onCheckedChange={(checked) => toggle(location.id, checked === true)}
                      />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {location.path.split(" / ").join(" › ")}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </QueryBlock>
        </section>
      ) : null}

      {activeIds.length > 0 && labels.isLoading ? (
        <div className="print:hidden">
          <BlockLoading rows={2} />
        </div>
      ) : null}

      {labels.isError ? (
        <div className="print:hidden">
          <BlockError
            message={t("locations.labels.loadFailed")}
            error={labels.error}
            onRetry={() => void labels.refetch()}
            retrying={labels.isFetching}
          />
        </div>
      ) : null}

      {skippedCount > 0 ? (
        <p className="text-sm text-muted-foreground print:hidden">
          {t("locations.labels.skipped", { count: skippedCount })}
        </p>
      ) : null}

      {activeIds.length > 0 && bundles.length === 0 && labels.isSuccess ? (
        <p className="text-sm text-muted-foreground print:hidden">
          {t("locations.labels.notFound")}
        </p>
      ) : null}

      {bundles.length > 0 ? (
        <div className="grid justify-start gap-4 [grid-template-columns:repeat(auto-fill,minmax(6cm,6cm))] print:block">
          {bundles.map((bundle) => {
            const key = String(bundle.locationId)
            const qrUrl = qrUrls[key]
            return (
              <div
                key={key}
                data-testid={`location-label-${bundle.locationId}`}
                className="box-border flex min-h-[4cm] w-[6cm] break-inside-avoid flex-col items-center justify-center gap-1.5 rounded-sm border border-black/20 bg-white p-2 text-center text-black print:inline-flex print:rounded-none print:border print:border-black/20"
              >
                {qrUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={qrUrl}
                    alt={t("locations.labels.qrAlt", { name: bundle.label.name })}
                    className="h-[2.65cm] w-[2.65cm]"
                  />
                ) : (
                  <div className="h-[2.65cm] w-[2.65cm] rounded-sm bg-neutral-100" />
                )}
                <div className="w-full truncate text-[0.75rem] font-semibold leading-tight">
                  {bundle.label.name}
                </div>
                <div className="w-full truncate text-[0.6rem] text-neutral-600">
                  {bundle.label.path}
                </div>
                <div className="w-full truncate text-[0.6rem] text-neutral-600">
                  {t("locations.labels.itemCount", {
                    count: bundle.label.item_count,
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </PageFrame>
  )
}
