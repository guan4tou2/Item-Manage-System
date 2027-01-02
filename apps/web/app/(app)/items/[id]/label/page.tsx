"use client"

import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"

import { BackLink } from "@/components/common/back-link"
import { BlockError, BlockLoading } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { LabelBarcode } from "@/components/items/label-barcode"
import { Button } from "@/components/ui/button"
import { isApiError } from "@/lib/api/client"
import { useItemLabel, useItemQrObjectUrl } from "@/lib/hooks/use-label"

export default function ItemLabelPage() {
  const t = useTranslations()
  const params = useParams<{ id: string }>()
  const id = params?.id ?? ""
  const label = useItemLabel(id)
  const qrUrl = useItemQrObjectUrl(id)

  if (label.isLoading) {
    return (
      <PageFrame width="form">
        <BlockLoading rows={3} />
      </PageFrame>
    )
  }
  if (label.isError || !label.data) {
    const missing = !label.isError || (isApiError(label.error) && label.error.status === 404)
    return (
      <PageFrame width="form">
        <BackLink href="/items">{t("nav.items")}</BackLink>
        {missing ? (
          <p className="text-sm text-muted-foreground">{t("items.detail.notFound")}</p>
        ) : (
          <BlockError message={t("items.labels.loadFailed")} error={label.error} onRetry={() => void label.refetch()} retrying={label.isFetching} />
        )}
      </PageFrame>
    )
  }
  const data = label.data

  return (
    <PageFrame width="form" className="print:space-y-0">
      <div className="space-y-4 print:hidden">
        <BackLink href={`/items/${id}`}>{data.name}</BackLink>
        <PageHeading title={t("items.labels.title")}>
          <Button onClick={() => window.print()}>{t("items.labels.print", { count: 1 })}</Button>
        </PageHeading>
      </div>

      {/*
        下面這個框就是印出來的標籤，約 6×4cm。貼紙永遠是白底黑字，所以用固定的中性色，
        不跟著深色模式換色（深色的 muted 前景在白底上只有 2:1）。螢幕上最小 12px，列印時縮回貼紙尺寸。
      */}
      <div
        className="box-border flex w-[6cm] flex-col items-center gap-2 break-inside-avoid rounded-sm border border-black/20 bg-white p-2 text-center text-black print:border-0"
        style={{ minHeight: "4cm" }}
      >
        {qrUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrUrl}
            alt={t("items.labels.qrAlt", { name: data.name })}
            className="h-[3.2cm] w-[3.2cm]"
          />
        ) : (
          <div className="h-[3.2cm] w-[3.2cm] bg-neutral-100" />
        )}
        <p className="w-full truncate text-sm font-semibold leading-tight print:text-[0.75rem]">
          {data.name}
        </p>
        <div className="w-full truncate text-xs tabular-nums text-neutral-700 print:text-[0.6rem]">
          #{data.item_id.slice(0, 8)} · x{data.quantity}
        </div>
        {data.barcode ? (
          <>
            {/* Phase 37：條碼圖（Code128）；不可編碼時只留下方文字 */}
            <LabelBarcode value={data.barcode} />
            <div className="w-full truncate font-mono text-xs print:text-[0.6rem]">
              {data.barcode}
            </div>
          </>
        ) : null}
      </div>
    </PageFrame>
  )
}
