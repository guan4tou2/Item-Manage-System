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

import { BarcodeSourceNote } from "./barcode-source-note"

interface Props {
  result: BarcodeLookup
  onRetry: () => void
}

const CARD = "space-y-3 rounded-sm border p-3"

/**
 * Phase 57：掃到系統裡沒有的商品條碼（取代 Phase 25 的外查結果卡）。
 *
 * 建議值依序來自家中紀錄、外部資料庫，都標明來源；「建立新物品」只是帶著條碼
 * 前往新增表單，欄位由表單帶入、使用者確認後才儲存，這裡不會自動建立任何東西。
 * 不載入外部圖片：瀏覽器直接向第三方取圖會洩漏使用者 IP，部署的 CSP 也不允許。
 */
export function BarcodeUnknownCard({ result, onRetry }: Props) {
  const t = useTranslations()
  const state = unknownBarcodeState(result)
  const suggestion = suggestionFromLookup(result)
  const createHref = newItemHref(result.code) as never
  const nameMatches = result.name_matches ?? []

  if (suggestion && (state === "history" || state === "ok")) {
    const merged = suggestion.mergedInto
    return (
      <div data-testid="barcode-external-card" data-state={state} className={CARD}>
        <BarcodeSourceNote source={suggestion.source} sourceUrl={suggestion.sourceUrl} />
        {state === "history" ? (
          <p className="text-sm">
            {merged
              ? t("barcodeLookup.history.mergedIntro", { name: merged.name })
              : t("barcodeLookup.history.deletedIntro")}
          </p>
        ) : null}
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{suggestion.name}</p>
          {suggestion.description ? (
            <p className="mt-1 break-words text-xs text-muted-foreground">
              {suggestion.description}
            </p>
          ) : null}
          {suggestion.unit ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("barcodeLookup.history.unit", { unit: suggestion.unit })}
            </p>
          ) : null}
        </div>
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
        <EditableOnly>
          <p className="text-xs text-muted-foreground">{t("barcodeLookup.createHint")}</p>
        </EditableOnly>
      </div>
    )
  }

  const canRetry = state === "unavailable" || state === "rate_limited"
  return (
    <div data-testid="barcode-external-card" data-state={state} className={CARD}>
      <p className="text-sm">{t(`barcodeLookup.status.${state as "not_found"}`)}</p>
      {state === "disabled" ? (
        <p className="text-xs text-muted-foreground">{t("barcodeLookup.disabledHint")}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canRetry ? <Button onClick={onRetry}>{t("barcodeLookup.retry")}</Button> : null}
        <EditableOnly>
          <Button asChild variant="outline">
            <Link href={createHref}>{t("barcodeLookup.create")}</Link>
          </Button>
        </EditableOnly>
      </div>
      <EditableOnly>
        <p className="text-xs text-muted-foreground">{t("barcodeLookup.createBarcodeOnlyHint")}</p>
      </EditableOnly>
    </div>
  )
}

function NameMatches({ matches }: { matches: BarcodeLocalMatch[] }) {
  const t = useTranslations()
  if (matches.length === 0) return null
  return (
    <div data-testid="barcode-name-matches" className="rounded-sm bg-muted/30 p-2">
      <p className="text-xs font-medium">{t("barcodeLookup.nameMatches.title")}</p>
      <ul className="mt-1 space-y-1">
        {matches.map((match) => (
          <li key={match.id}>
            <Link
              href={`/items/${match.id}` as never}
              className="flex min-h-11 items-center justify-between gap-3 rounded-sm px-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{match.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {match.location_path ?? t("scan.candidates.noLocation")}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {t("scan.candidates.quantity", { count: match.quantity })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
