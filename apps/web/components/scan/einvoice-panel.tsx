"use client"

import { useEffect, useRef, useState } from "react"
import type { Route } from "next"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { EinvoicePreview } from "@/lib/api/einvoice"
import { getApiErrorDetail, isApiError } from "@/lib/api/client"
import { formatCurrency } from "@/lib/format/currency"
import {
  useEinvoicePreview,
  useImportEinvoice,
  type EinvoiceCaptureState,
} from "@/lib/hooks/use-einvoice"
import { captureCodes, formatInvoiceNumber } from "@/lib/scan/einvoice"

interface Props {
  capture: EinvoiceCaptureState
  /** 還需要另一個條碼：請掃描器重新開始掃描。 */
  onScanMore: () => void
  /** 取消或完成：清除狀態並回到一般掃描。 */
  onClose: () => void
}

const ERROR_KEYS = {
  einvoice_invalid: "einvoice.errors.invalid",
  einvoice_left_required: "einvoice.errors.leftRequired",
  einvoice_no_items: "einvoice.errors.noItems",
} as const

function errorKey(error: unknown) {
  if (isApiError(error) && error.status === 403) return "einvoice.errors.forbidden" as const
  const detail = getApiErrorDetail(error)
  if (detail && detail in ERROR_KEYS) return ERROR_KEYS[detail as keyof typeof ERROR_KEYS]
  return "einvoice.errors.generic" as const
}

/** 格式不符等重試也不會成功的錯誤。 */
function isPermanent(error: unknown) {
  return isApiError(error) && (error.status === 422 || error.status === 403)
}

function formatDate(value: string, locale: string) {
  const parsed = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return value
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(parsed)
}

/**
 * 電子發票 QR 匯入（Phase 56）：引導掃描左右兩個條碼 → 顯示解析結果 →
 * 使用者確認後建立「待確認草稿」。草稿再沿用既有的收據審核流程逐項入庫。
 */
export function EinvoicePanel({ capture, onScanMore, onClose }: Props) {
  const t = useTranslations()
  const locale = useLocale()
  const router = useRouter()
  const preview = useEinvoicePreview(capture)
  const importer = useImportEinvoice()
  const [merchant, setMerchant] = useState("")

  const data = capture.left ? preview.data : undefined
  const awaitingLeft = capture.left === null
  const awaitingRight =
    !awaitingLeft &&
    capture.right === null &&
    !capture.skipRight &&
    data?.needs_right === true &&
    !data.duplicate_receipt_id
  const scanMore = awaitingLeft || awaitingRight

  const scanMoreRef = useRef(onScanMore)
  useEffect(() => {
    scanMoreRef.current = onScanMore
  })
  useEffect(() => {
    if (scanMore) scanMoreRef.current()
  }, [scanMore, capture.nonce])

  function submit() {
    const codes = captureCodes(capture)
    if (!codes || importer.isPending) return
    importer.mutate(
      { codes, merchant: merchant.trim() || null },
      {
        onSuccess: (result) => {
          toast.success(t("einvoice.imported", { count: result.created.length }))
          router.push("/items/drafts" as Route)
        },
        onError: (error) => {
          // 另一個分頁或家人裝置剛匯入：重新整理預覽以顯示既有收據連結
          if (isApiError(error) && error.status === 409) void preview.refetch()
        },
      },
    )
  }

  const cancel = (
    <Button type="button" variant="outline" onClick={onClose}>
      {t("einvoice.cancel")}
    </Button>
  )

  return (
    <section
      data-testid="einvoice-panel"
      aria-labelledby="einvoice-panel-title"
      className="space-y-3 rounded-sm border p-3 text-sm"
    >
      <h2 id="einvoice-panel-title" className="font-semibold">
        {t("einvoice.title")}
      </h2>

      {awaitingLeft ? (
        <>
          <p role="status">{t("einvoice.scanLeft")}</p>
          {cancel}
        </>
      ) : null}

      {!awaitingLeft && preview.isPending ? (
        <p role="status" aria-live="polite">
          {t("einvoice.parsing")}
        </p>
      ) : null}

      {!awaitingLeft && preview.isError ? (
        <>
          <p role="alert">{t(errorKey(preview.error))}</p>
          <div className="flex flex-wrap gap-2">
            {!isPermanent(preview.error) ? (
              <Button type="button" onClick={() => void preview.refetch()}>
                {t("einvoice.errors.retry")}
              </Button>
            ) : null}
            {cancel}
          </div>
        </>
      ) : null}

      {data ? (
        <>
          <InvoiceSummary data={data} locale={locale} />

          {data.duplicate_receipt_id ? (
            <>
              <p role="status" className="font-medium">
                {t("einvoice.duplicate.title")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/items/drafts/receipts/${data.duplicate_receipt_id}` as Route}
                  className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
                >
                  {t("einvoice.duplicate.view")}
                </Link>
                <Button type="button" variant="outline" onClick={onClose}>
                  {t("einvoice.scanNext")}
                </Button>
              </div>
            </>
          ) : awaitingRight ? (
            <>
              <p role="status" aria-live="polite">
                {t("einvoice.scanRight", { count: data.items.length })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={capture.skip}>
                  {t("einvoice.skipRight")}
                </Button>
                {cancel}
              </div>
            </>
          ) : (
            <>
              <InvoiceItems data={data} locale={locale} />
              <InvoiceNotices data={data} locale={locale} />
              {data.importable_count > 0 ? (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="einvoice-merchant">{t("einvoice.merchant.label")}</Label>
                    <Input
                      id="einvoice-merchant"
                      value={merchant}
                      maxLength={100}
                      onChange={(event) => setMerchant(event.target.value)}
                      aria-describedby="einvoice-merchant-hint"
                    />
                    <p id="einvoice-merchant-hint" className="text-xs text-muted-foreground">
                      {t("einvoice.merchant.hint")}
                    </p>
                  </div>
                  <p className="text-muted-foreground">{t("einvoice.confirmHint")}</p>
                </>
              ) : (
                <p role="status">{t("einvoice.errors.noItems")}</p>
              )}
              {importer.isError && !(isApiError(importer.error) && importer.error.status === 409) ? (
                <p role="alert" className="text-destructive">
                  {t(errorKey(importer.error))}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {data.importable_count > 0 ? (
                  <Button type="button" onClick={submit} disabled={importer.isPending}>
                    {importer.isPending
                      ? t("einvoice.importing")
                      : t("einvoice.import", { count: data.importable_count })}
                  </Button>
                ) : null}
                {cancel}
              </div>
            </>
          )}
        </>
      ) : null}
    </section>
  )
}

function InvoiceSummary({ data, locale }: { data: EinvoicePreview; locale: string }) {
  const t = useTranslations("einvoice.fields")
  const rows: Array<[string, string, boolean]> = [
    [t("number"), formatInvoiceNumber(data.invoice_number), true],
    [t("date"), formatDate(data.invoice_date, locale), false],
    [t("seller"), data.seller_tax_id, true],
  ]
  if (data.buyer_tax_id) rows.push([t("buyer"), data.buyer_tax_id, true])
  rows.push([t("total"), formatCurrency(data.total, data.currency, locale), false])
  return (
    <dl className="divide-y">
      {rows.map(([label, value, mono]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className={mono ? "break-all font-mono" : "break-all text-right tabular-nums"}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function InvoiceItems({ data, locale }: { data: EinvoicePreview; locale: string }) {
  const t = useTranslations("einvoice.items")
  if (data.items.length === 0) return null
  const money = (value: string) => formatCurrency(value, data.currency, locale)
  return (
    <div className="space-y-1">
      <h3 className="font-medium">{t("title", { count: data.items.length })}</h3>
      <ul className="divide-y" data-testid="einvoice-items">
        {data.items.map((item, index) => (
          <li key={index} className="flex min-w-0 items-baseline justify-between gap-3 py-2">
            <div className="min-w-0">
              <div className="break-words">{item.name || t("untitled")}</div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {t("line", { quantity: Number(item.quantity), price: money(item.unit_price) })}
                {!item.importable ? <span className="ml-2">{t("adjustment")}</span> : null}
              </div>
            </div>
            <div className="shrink-0 tabular-nums">{money(item.subtotal)}</div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function InvoiceNotices({ data, locale }: { data: EinvoicePreview; locale: string }) {
  const t = useTranslations("einvoice.notices")
  const notices: string[] = []
  if (data.truncated) {
    const total = Math.max(data.total_count ?? 0, data.recorded_count ?? 0)
    notices.push(
      total > data.items.length
        ? t("truncated", { parsed: data.items.length, total })
        : t("truncatedLimit", { count: data.importable_count }),
    )
  }
  if (data.balance_status === "discrepancy" && data.discrepancy !== null) {
    notices.push(
      t("discrepancy", { amount: formatCurrency(data.discrepancy, data.currency, locale) }),
    )
  }
  if (data.currency === "XXX") notices.push(t("currencyUnknown"))
  if (data.warnings.includes("name_encoding_uncertain")) notices.push(t("encoding"))
  if (data.warnings.includes("malformed_items") || data.warnings.includes("base64_invalid")) {
    notices.push(t("malformed"))
  }
  if (notices.length === 0) return null
  return (
    <ul role="status" className="space-y-1 text-muted-foreground">
      {notices.map((notice) => (
        <li key={notice}>{notice}</li>
      ))}
    </ul>
  )
}
