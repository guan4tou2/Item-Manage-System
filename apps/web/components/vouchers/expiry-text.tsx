"use client"

import { useLocale, useTranslations } from "next-intl"

import type { Voucher } from "@/lib/api/vouchers"
import { formatDate } from "@/lib/format/date"
import { cn } from "@/lib/utils"

/** 到期日與剩下的天數；三天內用提醒色。沒有期限時不顯示。 */
export function ExpiryText({ voucher, className }: {
  voucher: Pick<Voucher, "expires_on" | "days_left">
  className?: string
}) {
  const t = useTranslations("vouchers")
  const locale = useLocale()
  const { expires_on: day, days_left: left } = voucher
  if (!day || left === null) return null
  const date = formatDate(day, locale)
  return (
    <span className={cn("tabular-nums", left >= 0 && left <= 3 && "font-medium text-warning", className)}>
      {left < 0 ? t("expiredOn", { date }) : left === 0 ? t("expiresToday") : t("expiresIn", { date, days: left })}
    </span>
  )
}
