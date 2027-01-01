"use client"

import { useLocale, useTranslations } from "next-intl"
import type { ReactNode } from "react"

import type { ReportPayload } from "@/lib/api/reports"
import { formatCurrency } from "@/lib/format/currency"

import { signedCurrency } from "./report-list"

function Section({
  title,
  testId,
  children,
}: {
  title: string
  testId: string
  children: ReactNode
}) {
  return (
    <section data-testid={testId} className="min-w-0 space-y-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** 一列一個數字的對照表：名稱靠左、數值靠右對齊，方便直向比較。 */
function Figures({ rows }: { rows: Array<{ label: string; value: ReactNode; testId?: string }> }) {
  return (
    <dl className="divide-y border-y text-sm">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="text-right font-medium tabular-nums [overflow-wrap:anywhere]" data-testid={row.testId}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * 報表詳情（Phase 31 月報、Phase 42 週報）：庫存現況、到期、動態、估值、熱門分類與位置。
 * 數字以對照表呈現而不是一格一個數字的卡片；桌面分兩欄，手機依序堆疊。
 */
export function ReportSummary({ payload }: { payload: ReportPayload }) {
  const t = useTranslations("reports.detail")
  const locale = useLocale()
  const weekly = payload.kind === "weekly"
  const numbers = new Intl.NumberFormat(locale)
  const count = (value: number) => numbers.format(value)
  const money = (value: string) => formatCurrency(value, payload.currency, locale)

  const delta = Number(payload.valuation.delta)
  const deltaClass = delta > 0 ? "text-success" : delta < 0 ? "text-destructive" : undefined

  const { activity } = payload
  const activityRows = [
    { label: t("created"), value: activity.items_created },
    { label: t("deleted"), value: activity.items_deleted },
    { label: t("qtyIn"), value: activity.quantity_in },
    { label: t("qtyOut"), value: activity.quantity_out },
    { label: t("loansOut"), value: activity.loans_out },
    { label: t("loansReturned"), value: activity.loans_returned },
    { label: t("loansOverdue"), value: activity.loans_overdue },
  ]
  // 沒有動態的週期不列出一整排 0，只留一句話；仍有逾期未還時保留那一列。
  const shownActivity = payload.has_activity
    ? activityRows
    : activityRows.filter((row) => row.value > 0)

  function buckets(list: ReportPayload["top_categories"], fallback: string) {
    return (
      <ul className="divide-y border-y text-sm">
        {list.map((bucket, index) => (
          <li
            key={`${bucket.label ?? "none"}-${index}`}
            className="flex items-baseline justify-between gap-4 py-2"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{bucket.label ?? fallback}</span>
            <span className="shrink-0 tabular-nums">{t("itemsUnit", { count: bucket.count })}</span>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
      <div className="space-y-8">
        <Section title={t("inventory")} testId="report-inventory">
          <Figures
            rows={[
              { label: t("items"), value: count(payload.totals.item_count) },
              { label: t("quantity"), value: count(payload.totals.quantity) },
            ]}
          />
        </Section>
        <Section title={t(weekly ? "expiryWeekly" : "expiry")} testId="report-expiry">
          <Figures
            rows={[
              { label: t("expiringSoon"), value: count(payload.expiry.expiring_soon) },
              { label: t("expired"), value: count(payload.expiry.expired) },
            ]}
          />
        </Section>
        <Section title={t("valuation")} testId="report-valuation">
          <Figures
            rows={[
              { label: t(weekly ? "startWeekly" : "start"), value: money(payload.valuation.start) },
              { label: t(weekly ? "endWeekly" : "end"), value: money(payload.valuation.end) },
              {
                label: t("delta"),
                value: (
                  <span className={deltaClass}>
                    {signedCurrency(payload.valuation.delta, payload.currency, locale)}
                  </span>
                ),
                testId: "report-valuation-delta",
              },
            ]}
          />
          {payload.valuation.unpriced_items > 0 && (
            <p className="text-sm text-muted-foreground" data-testid="report-unpriced">
              {t("unpriced", { count: payload.valuation.unpriced_items })}
            </p>
          )}
        </Section>
      </div>

      <div className="space-y-8">
        <Section title={t(weekly ? "activityWeekly" : "activity")} testId="report-activity">
          {payload.has_activity ? null : (
            <p className="text-sm">{t(weekly ? "noActivityWeekly" : "noActivity")}</p>
          )}
          {shownActivity.length > 0 ? (
            <Figures rows={shownActivity.map((row) => ({ ...row, value: count(row.value) }))} />
          ) : null}
        </Section>
        {payload.top_categories.length > 0 ? (
          <Section title={t("topCategories")} testId="report-top-categories">
            {buckets(payload.top_categories, t("uncategorized"))}
          </Section>
        ) : null}
        {payload.top_locations.length > 0 ? (
          <Section title={t("topLocations")} testId="report-top-locations">
            {buckets(payload.top_locations, t("unassigned"))}
          </Section>
        ) : null}
      </div>
    </div>
  )
}
