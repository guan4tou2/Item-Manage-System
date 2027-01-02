"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"

import { AuthImage } from "@/components/common/auth-image"
import type { BarcodeLocalMatch } from "@/lib/api/barcodes"

interface Props {
  matches: BarcodeLocalMatch[]
  /** 有給時點選後留在掃描頁（由掃描器顯示該物品的取用／補貨）；沒給則前往物品頁。 */
  onSelect?: (id: string) => void
}

/** 同一個條碼對到多件物品：一列一件，有照片才顯示縮圖，名稱、位置、數量（DESIGN.md §7.2 清單）。 */
export function BarcodeCandidates({ matches, onSelect }: Props) {
  const t = useTranslations()
  if (matches.length === 0) return null

  return (
    <div data-testid="barcode-candidates" className="space-y-1">
      <h2 className="text-sm font-semibold">
        {t("scan.candidates.title", { count: matches.length })}
      </h2>
      <ul role="list" className="divide-y border-y">
        {matches.map((match) => (
          <li key={match.id}>
            <Link
              href={`/items/${match.id}` as never}
              onClick={
                onSelect
                  ? (event) => {
                      event.preventDefault()
                      onSelect(match.id)
                    }
                  : undefined
              }
              className="flex min-h-11 items-center gap-3 rounded-sm py-2.5 hover:bg-accent/60"
            >
              {match.image_id ? (
                <AuthImage
                  imageId={match.image_id}
                  alt=""
                  className="size-10 shrink-0 rounded-sm object-cover"
                  fallback={null}
                />
              ) : null}
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium [overflow-wrap:anywhere]">
                  {match.name}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {match.location_path ?? t("scan.candidates.noLocation")}
                </span>
              </span>
              <span className="shrink-0 text-sm tabular-nums">{match.quantity}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
