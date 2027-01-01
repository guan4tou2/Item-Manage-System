"use client"

import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useState, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { formatCurrency } from "@/lib/format/currency"

export interface BreakdownRow {
  key: string
  name: string
  count: number
  /** 這一列的估值；沒有成本資料時省略。 */
  value?: number
  /** 物品清單中對應的篩選；「未分類」這類沒有對應篩選的列省略。 */
  href?: string
}

interface Props {
  /** 表格的名稱（區塊標題由頁面負責）。 */
  title: string
  /** 第一欄的欄名（分類、位置、標籤、倉庫）。 */
  nameHeader: string
  rows: BreakdownRow[]
  /** 有給幣別時多一欄估值。 */
  currency?: string
  /** 預設顯示的列數；其餘收在「顯示全部」後面。 */
  initialRows?: number
}

function RowName({ href, children }: { href?: string; children: ReactNode }) {
  const layout = "block min-h-11 py-2"
  return href ? (
    <Link
      href={href as never}
      className={`group rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring ${layout}`}
    >
      {children}
    </Link>
  ) : (
    <span className={layout}>{children}</span>
  )
}

/**
 * 依分類／位置／標籤／倉庫的數量表（DESIGN.md §3.4、§7.2）。
 *
 * 表格本身就是圖表的文字版本：每列有名稱、件數與估值，長條只用單一資料色表示比例，
 * 不靠顏色區分項目。名稱連到物品清單裡對應的篩選。
 */
export function BreakdownTable({ title, nameHeader, rows, currency, initialRows = 8 }: Props) {
  const t = useTranslations("stats")
  const locale = useLocale()
  const [expanded, setExpanded] = useState(false)
  const max = rows.reduce((top, row) => Math.max(top, row.count), 0)
  const visible = expanded ? rows : rows.slice(0, initialRows)
  const numbers = new Intl.NumberFormat(locale)

  return (
    <div className="min-w-0">
      <table aria-label={title} className="w-full text-sm">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th scope="col" className="pb-1 text-left font-normal">
              {nameHeader}
            </th>
            <th scope="col" className="pb-1 pl-4 text-right font-normal whitespace-nowrap">
              {t("columns.count")}
            </th>
            {currency ? (
              <th scope="col" className="pb-1 pl-4 text-right font-normal whitespace-nowrap">
                {t("columns.value")}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="border-y [&>tr+tr]:border-t">
          {visible.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="w-full p-0 text-left font-normal">
                {/* 名稱與長條整塊是連結：手機上的點按範圍是整列高度，不是一行字。 */}
                <RowName href={row.href}>
                  <span
                    className={
                      row.href
                        ? "underline decoration-border underline-offset-4 [overflow-wrap:anywhere] group-hover:decoration-foreground"
                        : "[overflow-wrap:anywhere]"
                    }
                  >
                    {row.name}
                  </span>
                  <span aria-hidden className="mt-1.5 block h-1.5 rounded-sm bg-muted">
                    <span
                      className="block h-full rounded-sm bg-chart-1"
                      style={{ width: `${max > 0 ? Math.max(2, (row.count / max) * 100) : 0}%` }}
                    />
                  </span>
                </RowName>
              </th>
              <td className="py-2 pl-4 text-right align-top whitespace-nowrap tabular-nums">
                {numbers.format(row.count)}
              </td>
              {currency ? (
                <td className="py-2 pl-4 text-right align-top whitespace-nowrap tabular-nums">
                  {row.value && row.value > 0 ? formatCurrency(row.value, currency, locale) : "—"}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > initialRows ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-1 -ml-3 min-h-11 text-muted-foreground"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? t("showFewer", { count: initialRows }) : t("showAll", { count: rows.length })}
        </Button>
      ) : null}
    </div>
  )
}
