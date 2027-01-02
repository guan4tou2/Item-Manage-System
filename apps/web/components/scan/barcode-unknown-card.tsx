"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"

import { EditableOnly } from "@/components/common/editable-only"
import { Button } from "@/components/ui/button"
import type { BarcodeLocalMatch, BarcodeLookup } from "@/lib/api/barcodes"
import {
  newItemHref,
  suggestionFromLookup,
  unknownBarcodeState,
} from "@/lib/scan/barcode-suggestion"

import { checkDigitValid } from "./barcode-check"
import { BarcodeSourceNote } from "./barcode-source-note"

interface Props {
  result: BarcodeLookup
  onRetry: () => void
}

/**
 * 掃到系統裡沒有的商品條碼（Phase 57）。
 *
 * 建議值依序來自家中紀錄、外部資料庫，都標明來源；「建立新物品」只是帶著條碼
 * 前往新增表單，欄位由表單帶入、使用者確認後才儲存，這裡不會自動建立任何東西。
 * 不載入外部圖片：瀏覽器直接向第三方取圖會洩漏使用者 IP，部署的 CSP 也不允許。
 *
 * 版面：條碼一行、狀態一行、一個主要動作。外框由掃描結果區提供，這裡不再包一層。
 */
export function BarcodeUnknownCard({ result, onRetry }: Props) {
  const t = useTranslations()
  const state = unknownBarcodeState(result)
  const suggestion = suggestionFromLookup(result)
  const createHref = newItemHref(result.code) as never
  const nameMatches = result.name_matches ?? []
  const code = (
    <>
      <p className="font-mono text-sm [overflow-wrap:anywhere]" data-testid="barcode-unknown-code">
        {result.code}
      </p>
      {checkDigitValid(result.code) === false ? (
        <p role="status" data-testid="barcode-check-digit" className="text-sm text-warning">
          {t("barcodeLookup.checkDigit")}
        </p>
      ) : null}
    </>
  )

  if (suggestion && (state === "history" || state === "ok")) {
    const merged = suggestion.mergedInto
    return (
      <div data-testid="barcode-external-card" data-state={state} className="space-y-3">
        {code}
        {state === "history" ? (
          <p className="text-sm">
            {merged
              ? t("barcodeLookup.history.mergedIntro", { name: merged.name })
              : t("barcodeLookup.history.deletedIntro")}
          </p>
        ) : null}
        <div className="min-w-0">
          <h2 className="text-base font-semibold [overflow-wrap:anywhere]">{suggestion.name}</h2>
          {suggestion.description ? (
            <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {suggestion.description}
            </p>
          ) : null}
          {suggestion.unit ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {t("barcodeLookup.history.unit", { unit: suggestion.unit })}
            </p>
          ) : null}
        </div>
        <BarcodeSourceNote source={suggestion.source} sourceUrl={suggestion.sourceUrl} />
        <NameMatches matches={nameMatches} />
        <div className="flex flex-wrap gap-2">
          {merged ? (
            <Button asChild>
              <Link href={`/items/${merged.id}` as never}>
                {t("barcodeLookup.history.openMerged", { name: merged.name })}
              </Link>
            </Button>
          ) : null}
          <EditableOnly>
            <Button asChild variant={merged ? "outline" : "default"}>
              <Link href={createHref}>{t("barcodeLookup.create")}</Link>
            </Button>
          </EditableOnly>
        </div>
      </div>
    )
  }

  const canRetry = state === "unavailable" || state === "rate_limited"
  return (
    <div data-testid="barcode-external-card" data-state={state} className="space-y-3">
      {code}
      <p className="text-sm">{t(`barcodeLookup.status.${state as "not_found"}`)}</p>
      <NameMatches matches={nameMatches} />
      <div className="flex flex-wrap gap-2">
        <EditableOnly>
          <Button asChild>
            <Link href={createHref}>{t("barcodeLookup.create")}</Link>
          </Button>
        </EditableOnly>
        {canRetry ? (
          <Button variant="outline" onClick={onRetry}>
            {t("state.retry")}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function NameMatches({ matches }: { matches: BarcodeLocalMatch[] }) {
  const t = useTranslations()
  if (matches.length === 0) return null
  return (
    <div data-testid="barcode-name-matches" className="space-y-1">
      <h3 className="text-sm font-medium">{t("barcodeLookup.nameMatches.title")}</h3>
      <ul role="list" className="divide-y border-y">
        {matches.map((match) => (
          <li key={match.id}>
            <Link
              href={`/items/${match.id}` as never}
              className="flex min-h-11 items-center justify-between gap-3 rounded-sm py-2 text-sm hover:bg-accent/60"
            >
              <span className="min-w-0">
                <span className="block font-medium [overflow-wrap:anywhere]">{match.name}</span>
                <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {match.location_path ?? t("scan.candidates.noLocation")}
                </span>
              </span>
              <span className="shrink-0 tabular-nums">{match.quantity}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
