"use client"

import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"

import { ListRow, RowList } from "@/components/common/list-row"
import type { ReportRead } from "@/lib/api/reports"
import { formatCurrency } from "@/lib/format/currency"
import { formatDateTime } from "@/lib/format/date"
import { formatPeriod, formatPeriodRange } from "@/lib/format/period"

export function reportPeriodLabel(report: ReportRead, locale: string): string {
  return report.kind === "weekly"
    ? formatPeriodRange(report.payload.period_start, report.payload.period_end, locale)
    : formatPeriod(report.period, locale)
}

/** 估值變化帶正負號；方向由符號表示，不只靠顏色。 */
export function signedCurrency(value: string, currency: string, locale: string): string {
  const amount = formatCurrency(value, currency, locale)
  return Number(value) > 0 ? `+${amount}` : amount
}

/**
 * 報表清單（Phase 31 月報、Phase 42 週報）。
 * 手機是一列一份的收據行；平板以上是可以直向比較的表格（DESIGN.md §7.2 清單與表格）。
 */
export function ReportList({ reports }: { reports: ReportRead[] }) {
  const t = useTranslations("reports")
  const locale = useLocale()
  const numbers = new Intl.NumberFormat(locale)

  const rows = reports.map((report) => {
    const { payload } = report
    const weekly = report.kind === "weekly"
    return {
      id: report.id,
      href: `/reports/${report.id}`,
      label: reportPeriodLabel(report, locale),
      kind: t(weekly ? "kind.weekly" : "kind.monthly"),
      quiet: payload.has_activity ? null : t(weekly ? "noActivityWeekly" : "noActivity"),
      items: payload.totals.item_count,
      created: payload.activity.items_created,
      used: payload.activity.quantity_out,
      delta: signedCurrency(payload.valuation.delta, payload.currency, locale),
      generatedAt: formatDateTime(report.generated_at, locale),
    }
  })

  return (
    <>
      <RowList className="md:hidden" aria-label={t("title")}>
        {rows.map((row) => (
          <ListRow
            key={row.id}
            href={row.href}
            title={row.label}
            subtitle={
              row.quiet
                ? `${row.kind}・${row.quiet}`
                : `${row.kind}・${t("summary.created", { count: row.created })}・${t("summary.used", { count: row.used })}`
            }
            value={row.delta}
          />
        ))}
      </RowList>

      <table className="hidden w-full text-sm md:table">
        <thead>
          <tr className="text-left text-xs text-muted-foreground [&>th]:pb-2 [&>th]:font-normal">
            <th scope="col">{t("columns.period")}</th>
            <th scope="col" className="pl-4">{t("columns.kind")}</th>
            <th scope="col" className="pl-4 text-right">{t("columns.items")}</th>
            <th scope="col" className="pl-4 text-right">{t("columns.created")}</th>
            <th scope="col" className="pl-4 text-right">{t("columns.used")}</th>
            <th scope="col" className="pl-4 text-right">{t("columns.valueDelta")}</th>
            <th scope="col" className="pl-4 text-right">{t("columns.generatedAt")}</th>
          </tr>
        </thead>
        <tbody className="border-y [&>tr+tr]:border-t">
          {rows.map((row) => (
            <tr key={row.id} data-testid="report-row" className="hover:bg-accent/50">
              <th scope="row" className="p-0 text-left font-medium">
                <Link
                  href={row.href as never}
                  className="flex min-h-11 items-center rounded-sm py-2 underline decoration-border underline-offset-4 hover:decoration-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {row.label}
                </Link>
              </th>
              <td className="pl-4 whitespace-nowrap text-muted-foreground">
                {row.quiet ? `${row.kind}・${row.quiet}` : row.kind}
              </td>
              <td className="pl-4 text-right tabular-nums">{numbers.format(row.items)}</td>
              <td className="pl-4 text-right tabular-nums">{numbers.format(row.created)}</td>
              <td className="pl-4 text-right tabular-nums">{numbers.format(row.used)}</td>
              <td className="pl-4 text-right whitespace-nowrap tabular-nums">{row.delta}</td>
              <td className="pl-4 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                {row.generatedAt}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
