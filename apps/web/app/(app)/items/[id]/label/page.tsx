"use client"

import { PageFrame } from "@/components/common/page-frame"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { LabelBarcode } from "@/components/items/label-barcode"
import { useItemLabel, useItemQrObjectUrl } from "@/lib/hooks/use-label"

export default function ItemLabelPage() {
  const t = useTranslations()
  const params = useParams<{ id: string }>()
  const id = params?.id ?? ""
  const label = useItemLabel(id)
  const qrUrl = useItemQrObjectUrl(id)

  if (label.isLoading) {
    return (
      <PageFrame>
        <Skeleton className="h-64 w-full max-w-md" />
      </PageFrame>
    )
  }
  if (label.isError || !label.data) {
    return (
      <PageFrame>
        <h1 className="text-muted-foreground">{t("items.detail.notFound")}</h1>
      </PageFrame>
    )
  }
  const data = label.data

  return (
    <PageFrame className="print:space-y-0">
      <div className="flex items-center gap-2 print:hidden">
        <Button asChild variant="outline">
          <Link href={`/items/${id}` as never}>{t("items.detail.backToItem")}</Link>
        </Button>
        <Button onClick={() => window.print()}>{t("items.detail.print")}</Button>
      </div>

      {/*
        The label box below is what prints. Sized for a ~6x4cm sticker.
        CSS `break-inside: avoid` keeps it from splitting across pages.
      */}
      <div
        className="mx-auto box-border flex w-[6cm] flex-col items-center gap-2 break-inside-avoid rounded-sm border border-black/20 bg-white p-2 text-center text-black print:mx-0 print:border-0"
        style={{ minHeight: "4cm" }}
      >
        {qrUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrUrl}
            alt={`QR code for ${data.name}`}
            className="h-[3.2cm] w-[3.2cm]"
          />
        ) : (
          <Skeleton className="h-[3.2cm] w-[3.2cm]" />
        )}
        <h1 className="w-full truncate text-[0.75rem] font-semibold leading-tight">
          {data.name}
        </h1>
        <div className="w-full truncate text-[0.6rem] text-muted-foreground">
          #{data.item_id.slice(0, 8)} · x{data.quantity}
        </div>
        {data.barcode ? (
          <>
            {/* Phase 37：條碼圖（Code128）；不可編碼時只留下方文字 */}
            <LabelBarcode value={data.barcode} />
            <div className="w-full truncate font-mono text-[0.6rem]">
              {data.barcode}
            </div>
          </>
        ) : null}
      </div>
    </PageFrame>
  )
}
