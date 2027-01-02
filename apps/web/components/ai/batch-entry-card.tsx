"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"

import { activeDraftTotal } from "@/lib/api/ai-drafts"
import { useDraftCounts } from "@/lib/hooks/use-ai-drafts"

import { showAiEntry } from "./ai-availability"
import { useAiStatus } from "./use-ai-status"

/**
 * `/items/new` 標題旁通往「用照片或收據新增」的文字連結。
 *
 * - 伺服器沒有設定 AI、或還在查有沒有設定時整個不顯示（不在手動新增的路上推銷用不到的功能）
 * - 有待審核草稿時在連結後面帶出筆數；計數失敗不影響連結本身
 */
export function BatchEntryCard() {
  const t = useTranslations()
  const ai = useAiStatus()
  const counts = useDraftCounts()
  const total = counts.data ? activeDraftTotal(counts.data) : 0

  if (!showAiEntry(ai)) return null
  return (
    <Link
      href="/items/drafts"
      data-testid="batch-entry-card"
      className="inline-flex min-h-11 items-center rounded-sm text-sm text-primary underline underline-offset-4"
    >
      {t("items.list.addFromPhotos")}
      {total > 0 ? (
        <span data-testid="batch-entry-badge" className="tabular-nums">
          {t("items.new.batchEntry.badge", { count: total })}
        </span>
      ) : null}
    </Link>
  )
}
