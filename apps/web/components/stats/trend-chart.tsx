"use client"

import { useLocale, useTranslations } from "next-intl"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { chartColor } from "@/components/common/chart-colors"
import type { TrendPoint } from "@/lib/api/stats"

/** `2027-01-02` → `1/2`；圖表軸與表格共用，兩個語系都是月／日。 */
export function shortDay(day: string): string {
  const [, month, date] = day.split("-")
  return `${Number(month)}/${Number(date)}`
}

export interface TrendSummary {
  total: number
  /** 有新增的天數。 */
  activeDays: number
  peak: TrendPoint | null
}

export function summariseTrend(points: TrendPoint[]): TrendSummary {
  let peak: TrendPoint | null = null
  let total = 0
  let activeDays = 0
  for (const point of points) {
    total += point.count
    if (point.count > 0) activeDays += 1
    if (point.count > 0 && (peak === null || point.count > peak.count)) peak = point
  }
  return { total, activeDays, peak }
}

/** 少於這個天數有資料時，一句話就說完了，不畫圖。 */
const MIN_DAYS_FOR_CHART = 3

const AXIS_TICK = { fontSize: 12, fill: "hsl(var(--muted-foreground))" }

/**
 * 近 30 天每天新增的物品數（DESIGN.md §3.4）。
 *
 * - 先用一句話說結論（總數與最多的一天），圖表只在至少三天有資料時才畫。
 * - 單一系列、單一資料色；數值不靠顏色區分。
 * - 文字替代：摘要句是圖表的 `aria-label`，下方可展開逐日表格。
 */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const t = useTranslations("stats.trend")
  const locale = useLocale()
  const numbers = new Intl.NumberFormat(locale)
  const summary = summariseTrend(points)

  if (summary.peak === null) {
    return <p className="text-sm text-muted-foreground">{t("none")}</p>
  }

  const sentence = t("summary", {
    total: summary.total,
    date: shortDay(summary.peak.day),
    count: summary.peak.count,
  })
  const data = points.map((point) => ({ day: shortDay(point.day), count: point.count }))
  const active = points.filter((point) => point.count > 0)

  return (
    <div className="space-y-3">
      <p className="text-sm">{sentence}</p>
      {summary.activeDays >= MIN_DAYS_FOR_CHART ? (
        <>
          <div role="img" aria-label={sentence} className="h-48 w-full sm:h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis
                  dataKey="day"
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={{ stroke: "hsl(var(--border))" }}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis
                  allowDecimals={false}
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                  width={32}
                />
                <Tooltip
                  cursor={{ fill: "hsl(var(--muted))" }}
                  isAnimationActive={false}
                  content={({ active: shown, payload, label }) =>
                    shown && payload?.length ? (
                      <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md tabular-nums">
                        {t("tooltip", { date: String(label), count: Number(payload[0]?.value ?? 0) })}
                      </div>
                    ) : null
                  }
                />
                <Bar
                  dataKey="count"
                  fill={chartColor(0)}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={28}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              {t("tableToggle")}
            </summary>
            <table className="w-full max-w-xs">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="pb-1 text-left font-normal">
                    {t("columns.date")}
                  </th>
                  <th scope="col" className="pb-1 text-right font-normal">
                    {t("columns.count")}
                  </th>
                </tr>
              </thead>
              <tbody className="border-y [&>tr+tr]:border-t">
                {active.map((point) => (
                  <tr key={point.day}>
                    <th scope="row" className="py-1.5 text-left font-normal tabular-nums">
                      {shortDay(point.day)}
                    </th>
                    <td className="py-1.5 text-right tabular-nums">{numbers.format(point.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : null}
    </div>
  )
}
