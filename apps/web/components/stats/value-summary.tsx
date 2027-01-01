"use client"

import { useLocale, useTranslations } from "next-intl"

import type { ValueStats } from "@/lib/api/stats"
import { formatCurrency } from "@/lib/format/currency"

/**
 * 庫存估值摘要。沒有任何物品填寫成本時不顯示「NT$0」，改說明什麼時候會有數字
 * （DESIGN.md §2.1 數字、§9-2）。
 */
export function ValueSummary({ data }: { data: ValueStats }) {
  const t = useTranslations("stats.value")
  const locale = useLocale()

  if (data.priced_items === 0) {
    return <p className="max-w-measure text-sm">{t("zeroTotal")}</p>
  }

  return (
    <div className="space-y-1">
      <p
        className="text-2xl font-bold tabular-nums [overflow-wrap:anywhere]"
        data-testid="value-summary"
      >
        {formatCurrency(data.total_value, data.currency, locale)}
      </p>
      <p className="text-sm text-muted-foreground">
        {t("pricedLine", { priced: data.priced_items, total: data.total_items })}
        {data.unpriced_items > 0 ? t("unpricedLine", { unpriced: data.unpriced_items }) : null}
      </p>
    </div>
  )
}
