"use client"

import { BackLink } from "@/components/common/back-link"
import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { LabelBarcode } from "@/components/items/label-barcode"
import { getBulkItemLabelBundles, getItemLabelsPdf } from "@/lib/api/labels"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"

function uniqueIdsFromQuery(queryString: string): string[] {
  const params = new URLSearchParams(queryString)
  return Array.from(new Set(params.getAll("ids").filter(Boolean)))
}

export default function BulkItemLabelsPage() {
  const t = useTranslations()
  const searchParams = useSearchParams()
  const token = useAccessToken()
  const ids = useMemo(
    () => uniqueIdsFromQuery(searchParams.toString()),
    [searchParams],
  )
  const labels = useQuery({
    queryKey: ["labels", "bulk", ids],
    queryFn: () => getBulkItemLabelBundles(ids, token),
    enabled: token !== null && ids.length > 0,
    staleTime: 60_000,
  })
  const [qrUrls, setQrUrls] = useState<Record<string, string>>({})
  const [pdfLoading, setPdfLoading] = useState(false)
  const [pdfError, setPdfError] = useState("")
  const describe = useApiErrorMessage()

  useEffect(() => {
    if (!labels.data) {
      setQrUrls({})
      return
    }

    const nextUrls: Record<string, string> = {}
    for (const item of labels.data.items) {
      nextUrls[item.itemId] = URL.createObjectURL(item.qrBlob)
    }
    setQrUrls(nextUrls)

    return () => {
      for (const url of Object.values(nextUrls)) URL.revokeObjectURL(url)
    }
  }, [labels.data])

  if (ids.length === 0) {
    return (
      <PageFrame>
        <BackLink href="/items">{t("nav.items")}</BackLink>
        <PageHeading title={t("items.labels.title")} />
        {/* 沒帶物品進來時說明怎麼選，而不是只丟一句「沒有標籤」 */}
        <BlockEmpty
          action={
            <Button asChild>
              <Link href="/items">{t("items.labels.chooseItems")}</Link>
            </Button>
          }
        >
          {t("items.labels.empty")}
        </BlockEmpty>
      </PageFrame>
    )
  }

  if (labels.isLoading) {
    return (
      <PageFrame>
        <BlockLoading rows={4} />
      </PageFrame>
    )
  }
  if (labels.isError) {
    return (
      <PageFrame>
        <BackLink href="/items">{t("nav.items")}</BackLink>
        <PageHeading title={t("items.labels.title")} />
        <BlockError message={t("items.labels.loadFailed")} error={labels.error} onRetry={() => void labels.refetch()} retrying={labels.isFetching} />
      </PageFrame>
    )
  }

  const printableItems = labels.data?.items ?? []
  const skippedCount = labels.data?.skippedCount ?? 0

  async function handleDownloadPdf() {
    if (!token || printableItems.length === 0) return
    setPdfError("")
    setPdfLoading(true)
    try {
      const { blob, filename } = await getItemLabelsPdf(ids, token)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setPdfError(describe(error, t("items.labels.downloadFailed")))
    } finally {
      setPdfLoading(false)
    }
  }

  return (
    <PageFrame className="print:space-y-0">
      <div className="space-y-4 print:hidden">
        <BackLink href="/items">{t("nav.items")}</BackLink>
        <PageHeading title={t("items.labels.title")}>
          <Button
            type="button"
            variant="outline"
            onClick={handleDownloadPdf}
            disabled={printableItems.length === 0 || pdfLoading}
            aria-busy={pdfLoading || undefined}
          >
            {t("items.labels.downloadPdf")}
          </Button>
          <Button type="button" onClick={() => window.print()} disabled={printableItems.length === 0}>
            {printableItems.length > 0 ? t("items.labels.print", { count: printableItems.length }) : t("items.detail.print")}
          </Button>
        </PageHeading>
      </div>

      {pdfError ? (
        <p role="alert" className="text-sm text-destructive print:hidden">{pdfError}</p>
      ) : null}

      {skippedCount > 0 && printableItems.length > 0 ? (
        <p className="text-sm text-muted-foreground print:hidden">
          {t("items.labels.skipped", { count: skippedCount })}
        </p>
      ) : null}

      {printableItems.length === 0 ? (
        // 一張都拿不到：多半是連線或伺服器問題，給重試，而不是只說「已略過」
        <div className="print:hidden">
          <BlockError
            message={t(skippedCount > 0 ? "items.labels.loadFailed" : "items.labels.notFound")}
            onRetry={() => void labels.refetch()}
            retrying={labels.isFetching}
          />
        </div>
      ) : (
        <div className="grid justify-start gap-4 [grid-template-columns:repeat(auto-fill,minmax(6cm,6cm))] print:block">
          {printableItems.map((item) => {
            const qrUrl = qrUrls[item.itemId]
            return (
              <div
                key={item.itemId}
                className="box-border flex min-h-[4cm] w-[6cm] break-inside-avoid flex-col items-center justify-center gap-1.5 rounded-sm border border-black/20 bg-white p-2 text-center text-black print:inline-flex print:rounded-none print:border print:border-black/20"
              >
                {qrUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={qrUrl}
                    alt={t("items.labels.qrAlt", { name: item.label.name })}
                    className="h-[2.65cm] w-[2.65cm]"
                  />
                ) : (
                  <div className="h-[2.65cm] w-[2.65cm] rounded-sm bg-neutral-100" />
                )}
                <div className="w-full truncate text-sm font-semibold leading-tight print:text-[0.75rem]">
                  {item.label.name}
                </div>
                <div className="w-full truncate text-xs tabular-nums text-neutral-700 print:text-[0.6rem]">
                  #{item.label.item_id.slice(0, 8)} · x{item.label.quantity}
                </div>
                {item.label.barcode ? (
                  <>
                    {/* Phase 37：條碼圖（Code128）；不可編碼時只留下方文字 */}
                    <LabelBarcode value={item.label.barcode} />
                    <div className="w-full truncate font-mono text-xs print:text-[0.6rem]">
                      {item.label.barcode}
                    </div>
                  </>
                ) : null}
              </div>
            )
          })}
        </div>
      )}
    </PageFrame>
  )
}
