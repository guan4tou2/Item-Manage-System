"use client"

import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useFormatter, useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { listInventoryInsights } from "@/lib/api/inventory"
import { useAccessToken } from "@/lib/auth/use-auth"

/** `bare`：放在已經有標題的收合區塊裡（物品頁），不再畫自己的框與標題。 */
export function InventoryInsights({ itemId, bare = false }: { itemId?: string; bare?: boolean }) {
  const t = useTranslations("inventory")
  const format = useFormatter()
  const token = useAccessToken()
  const insights = useQuery({
    queryKey: ["inventory", "insights", itemId],
    queryFn: () => listInventoryInsights(itemId, token),
    enabled: token !== null,
  })
  return (
    <section className={bare ? "space-y-3" : "space-y-3 rounded-lg border p-4"} aria-label={bare ? t("insights.title") : undefined}>
      {bare ? null : <h2 className="text-sm font-semibold">{t("insights.title")}</h2>}
      {!insights.data && insights.isPending && <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>}
      {insights.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{t("insights.failed")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void insights.refetch()}>{t("retry")}</Button>
        </div>
      )}
      {insights.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("insights.empty")}</p>}
      {!!insights.data?.length && (
        <ul className="divide-y">
          {insights.data.map((row) => {
            const unit = row.unit || t("actions.baseUnit")
            return (
              <li key={row.item_id} className="space-y-1 py-2 text-sm">
                {!itemId && <Link href={`/items/${row.item_id}`} className="inline-flex min-h-11 items-center break-all font-medium underline-offset-4 hover:underline">{row.item_name}</Link>}
                <dl className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
                  {(["consumed", "expired", "damaged"] as const).map((key) => (
                    <div key={key}>
                      <dt className="text-muted-foreground">{t(`insights.${key}`)}</dt>
                      <dd>{format.number(row[key])} {unit}</dd>
                    </div>
                  ))}
                  <div>
                    <dt className="text-muted-foreground">{t("insights.forecast")}</dt>
                    <dd>{row.estimated_days_left == null ? t("insights.unavailable") : t("insights.days", { days: row.estimated_days_left })}</dd>
                  </div>
                </dl>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
