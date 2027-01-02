"use client"

import { useLocale, useTranslations } from "next-intl"

import { formatDate } from "@/lib/format/date"
import { cn } from "@/lib/utils"

const MS_PER_DAY = 86_400_000

/** Asia/Taipei 的「今天」ISO 日期（與後端 clock.py 同一時區定義）。 */
export function taipeiTodayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

/** 距離到期日天數（負數＝已過期）；以 Asia/Taipei 今天為基準。 */
export function daysUntil(iso: string, now: Date = new Date()): number {
  const target = Date.parse(`${iso}T00:00:00Z`)
  const today = Date.parse(`${taipeiTodayIso(now)}T00:00:00Z`)
  return Math.round((target - today) / MS_PER_DAY)
}

interface Props {
  date: string
  className?: string
  /** 天數 > 7 時的呈現：顯示中性日期文字（預設）或完全不渲染。 */
  fallback?: "date" | "none"
}

/** 到期徽章（DESIGN.md §3）：已過期紅、7 天內橙，搭配狀態文字。 */
export function ExpiryBadge({ date, className, fallback = "date" }: Props) {
  const t = useTranslations()
  const locale = useLocale()
  const days = daysUntil(date)

  if (days < 0) {
    return (
      <span
        data-status="expired"
        className={cn(
          "inline-flex items-center rounded-sm bg-badge-expired px-1.5 py-0.5 text-xs font-semibold text-badge-expired-foreground dark:ring-1 dark:ring-badge-expired-foreground/14",
          className,
        )}
      >
        {t("items.batches.expiredDays", { days: Math.abs(days) })}
      </span>
    )
  }

  if (days <= 7) {
    return (
      <span
        data-status="expiring"
        className={cn(
          "inline-flex items-center rounded-sm bg-badge-expiring px-1.5 py-0.5 text-xs font-semibold text-badge-expiring-foreground",
          className,
        )}
      >
        {days === 0 ? t("items.batches.expiresToday") : t("items.batches.daysLeft", { days })}
      </span>
    )
  }

  if (fallback === "none") return null
  return <span data-status="ok" className={cn("text-xs tabular-nums text-muted-foreground", className)}>{formatDate(date, locale)}</span>
}
