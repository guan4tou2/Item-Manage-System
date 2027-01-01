"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import type { ReactNode } from "react"

import { BlockEmpty, BlockLoading, QueryBlock } from "@/components/common/block-state"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { BreakdownTable, type BreakdownRow } from "@/components/stats/breakdown-table"
import { TrendChart } from "@/components/stats/trend-chart"
import { ValueSummary } from "@/components/stats/value-summary"
import { Button } from "@/components/ui/button"
import { useReadOnly } from "@/lib/auth/use-readonly"
import {
  useByCategory,
  useByLocation,
  useByTag,
  useByWarehouse,
  useStatsValue,
  useTrend,
} from "@/lib/hooks/use-stats"

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/**
 * 統計：庫存估值、近 30 天新增，以及依分類／位置／標籤／倉庫的數量表。
 *
 * 桌面把估值與趨勢、兩兩一組的數量表並排；手機依序堆疊。每個區塊各自處理載入與讀取失敗，
 * 沒有資料的區塊不出現；帳號裡還沒有物品時整頁只有一句說明與一個動作（DESIGN.md §2.1、§7.4）。
 */
export default function StatisticsPage() {
  const t = useTranslations("stats")
  const readOnly = useReadOnly()
  const value = useStatsValue()
  const trend = useTrend(30)
  const categories = useByCategory()
  const locations = useByLocation()
  const tags = useByTag(10)
  const warehouses = useByWarehouse()

  const noItems =
    value.data?.total_items === 0 &&
    categories.data?.length === 0 &&
    locations.data?.length === 0

  if (noItems) {
    return (
      <PageFrame>
        <PageTitle>{t("title")}</PageTitle>
        <BlockEmpty
          action={
            readOnly ? undefined : (
              <Button asChild>
                <Link href="/items/new">{t("empty.action")}</Link>
              </Button>
            )
          }
        >
          {t("empty.body")}
        </BlockEmpty>
      </PageFrame>
    )
  }

  const currency = value.data && value.data.priced_items > 0 ? value.data.currency : undefined
  const categoryValues = new Map(
    (value.data?.by_category ?? []).map((bucket) => [bucket.category_id, Number(bucket.value)]),
  )
  const locationValues = new Map(
    (value.data?.by_location ?? []).map((bucket) => [bucket.location_id, Number(bucket.value)]),
  )

  const warehouseValues = new Map(
    (value.data?.by_warehouse ?? []).map((bucket) => [bucket.warehouse_id, Number(bucket.value)]),
  )

  const categoryRows = (categories.data ?? []).map<BreakdownRow>((bucket) => ({
    key: String(bucket.category_id ?? "none"),
    name: bucket.name ?? t("byCategory.uncategorized"),
    count: bucket.count,
    value: categoryValues.get(bucket.category_id),
    href: bucket.category_id === null ? undefined : `/items?category=${bucket.category_id}`,
  }))
  const locationRows = (locations.data ?? []).map<BreakdownRow>((bucket) => ({
    key: String(bucket.location_id ?? "none"),
    name: bucket.label ?? t("byLocation.unplaced"),
    count: bucket.count,
    value: locationValues.get(bucket.location_id),
    href: bucket.location_id === null ? undefined : `/items?location=${bucket.location_id}`,
  }))
  const tagRows = (tags.data ?? []).map<BreakdownRow>((bucket) => ({
    key: String(bucket.tag_id),
    name: bucket.name,
    count: bucket.count,
    href: `/items?tags=${bucket.tag_id}`,
  }))
  const warehouseRows = (warehouses.data ?? []).map<BreakdownRow>((bucket) => ({
    key: String(bucket.warehouse_id ?? "none"),
    name: bucket.name ?? t("byWarehouse.unassigned"),
    count: bucket.count,
    value: warehouseValues.get(bucket.warehouse_id),
  }))
  // 沒有標籤、或所有物品都沒指定倉庫時，那張表沒有可比較的內容：整個區塊不出現。
  const showCategories = categories.data === undefined || categoryRows.length > 0
  const showLocations = locations.data === undefined || locationRows.length > 0
  const showTags = tags.data === undefined || tagRows.length > 0
  const showWarehouses =
    warehouses.data === undefined || warehouses.data.some((bucket) => bucket.warehouse_id !== null)

  return (
    <PageFrame>
      <PageTitle>{t("title")}</PageTitle>

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
        <Section title={t("value.sectionTitle")}>
          <QueryBlock query={value} loadingRows={2}>
            {(data) => <ValueSummary data={data} />}
          </QueryBlock>
        </Section>
        <div className="lg:col-span-2">
          <Section title={t("trend.title")}>
            <QueryBlock query={trend} loading={<BlockLoading rows={1} className="[&>div]:h-32" />}>
              {(points) => <TrendChart points={points} />}
            </QueryBlock>
          </Section>
        </div>
      </div>

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
        {showCategories ? (
          <Section title={t("byCategory.title")}>
            <QueryBlock query={categories} loadingRows={4}>
              {() => (
                <BreakdownTable
                  title={t("byCategory.title")}
                  nameHeader={t("columns.category")}
                  rows={categoryRows}
                  currency={currency}
                />
              )}
            </QueryBlock>
          </Section>
        ) : null}
        {showLocations ? (
          <Section title={t("byLocation.title")}>
            <QueryBlock query={locations} loadingRows={4}>
              {() => (
                <BreakdownTable
                  title={t("byLocation.title")}
                  nameHeader={t("columns.location")}
                  rows={locationRows}
                  currency={currency}
                />
              )}
            </QueryBlock>
          </Section>
        ) : null}
        {showTags ? (
          <Section title={t("byTag.title")}>
            <QueryBlock query={tags} loadingRows={4}>
              {() => (
                <BreakdownTable
                  title={t("byTag.title")}
                  nameHeader={t("columns.tag")}
                  rows={tagRows}
                />
              )}
            </QueryBlock>
          </Section>
        ) : null}
        {showWarehouses ? (
          <Section title={t("byWarehouse.title")}>
            <QueryBlock query={warehouses} loadingRows={4}>
              {() => (
                <BreakdownTable
                  title={t("byWarehouse.title")}
                  nameHeader={t("columns.warehouse")}
                  rows={warehouseRows}
                  currency={currency}
                />
              )}
            </QueryBlock>
          </Section>
        ) : null}
      </div>
    </PageFrame>
  )
}
