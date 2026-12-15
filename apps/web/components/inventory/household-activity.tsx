"use client"

import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useFormatter, useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { listHouseholdActivity } from "@/lib/api/inventory"
import { useAccessToken } from "@/lib/auth/use-auth"

export function HouseholdActivity() {
  const t = useTranslations("inventory")
  const tf = useTranslations("foodPlus")
  const format = useFormatter()
  const token = useAccessToken()
  const activity = useQuery({
    queryKey: ["inventory", "activity"],
    queryFn: () => listHouseholdActivity(token),
    enabled: token !== null,
  })
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h2 className="text-sm font-semibold">{t("activity.title")}</h2>
      {!activity.data && activity.isPending && <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>}
      {activity.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{t("activity.failed")}</p>
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => void activity.refetch()}>{t("retry")}</Button>
        </div>
      )}
      {activity.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("activity.empty")}</p>}
      {!!activity.data?.length && (
        <ul className="divide-y">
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
                  {format.dateTime(new Date(row.created_at), { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Taipei" })}
                </time>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
