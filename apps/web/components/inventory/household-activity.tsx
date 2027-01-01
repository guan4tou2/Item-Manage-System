"use client"

import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useFormatter, useLocale, useTranslations } from "next-intl"

import { BlockError } from "@/components/common/block-state"
import { formatRelativeTime } from "@/components/dashboard/relative-time"
import { listHouseholdActivity } from "@/lib/api/inventory"
import { useAccessToken } from "@/lib/auth/use-auth"

export function HouseholdActivity() {
  const t = useTranslations("inventory")
  const tf = useTranslations("foodPlus")
  const format = useFormatter()
  const locale = useLocale()
  const token = useAccessToken()
  const activity = useQuery({
    queryKey: ["inventory", "activity"],
    queryFn: () => listHouseholdActivity(token),
    enabled: token !== null,
  })
  // 沒有紀錄時不畫空殼（DESIGN.md §2.1）；讀取中也不佔位，避免出現後又消失。
  if (!activity.data?.length && !activity.isError) return null
  return (
    <section className="min-w-0 space-y-2" aria-label={t("activity.title")}>
      <h2 className="flex min-h-11 items-center text-base font-semibold">{t("activity.title")}</h2>
      {!activity.data && activity.isError && (
        <BlockError message={t("activity.failed")} retrying={activity.isFetching} onRetry={() => void activity.refetch()} />
      )}
      {!!activity.data?.length && (
        <ul className="divide-y border-y">
          {activity.data.map((row) => (
            <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-2 text-sm">
              <div className="min-w-0">
                <Link href={`/items/${row.item_id}`} className="inline-flex min-h-11 items-center break-all font-medium underline-offset-4 hover:underline">
                  {row.item_name}
                </Link>
                <p className="break-words text-muted-foreground">
                  {t("activity.event", {
                    actor: row.actor_name || t("activity.unknownActor"),
                    reason: row.reason === "waste" ? tf("wasteReasons.waste") : t.has(`reasons.${row.reason}`) ? t(`reasons.${row.reason}`) : t("activity.adjusted"),
                  })}
                  {row.reversed_at && ` · ${t("activity.reversed")}`}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p>{format.number(row.delta, { signDisplay: "always" })}</p>
                <time dateTime={row.created_at} className="text-xs text-muted-foreground">
                  {formatRelativeTime(row.created_at, locale)}
                </time>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
