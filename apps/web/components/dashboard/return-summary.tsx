"use client"

import type { Route } from "next"
import Link from "next/link"
import { ArrowUpRight, Clock } from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useFormatter, useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { dismissWelcomeSummary, recordWelcomeVisit } from "@/lib/api/welcome"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useAuthStore } from "@/lib/auth/auth-store"

const TODO_LINKS = {
  low_stock: "/shopping",
  food_expiring: "/home?tab=food",
  reminders_due: "/home?tab=today",
  shopping_open: "/shopping",
  handoffs_open: "/home?tab=today",
  loans_overdue: "/items?loan=overdue",
} satisfies Record<string, Route>

export function DashboardReturnSummary() {
  const t = useTranslations("welcome")
  const f = useFormatter()
  const token = useAccessToken()
  const actor = useAuthStore((state) => state.user?.id)
  const qc = useQueryClient()
  const key = ["welcome-visit", actor]
  const visit = useQuery({
    queryKey: key, queryFn: () => recordWelcomeVisit(token), enabled: !!actor && !!token,
    staleTime: 60_000,
  })
  const dismiss = useMutation({
    mutationFn: (until: string) => dismissWelcomeSummary(until, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  })
  const summary = visit.data?.summary
  if (!summary) {
    return visit.isError ? (
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">
        <span>{t("returnLoadError")}</span>
        <Button type="button" variant="outline" onClick={() => void visit.refetch()}>{t("retry")}</Button>
      </div>
    ) : null
  }
  const todoLinks = Object.entries(TODO_LINKS).filter(([kind]) => summary.todos[kind as keyof typeof TODO_LINKS] > 0)
  return (
    <Card className="space-y-4 border-primary/20 bg-primary/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Clock className="size-4" aria-hidden />{t("welcomeBack")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("since", { date: f.dateTime(new Date(summary.since), { dateStyle: "medium", timeZone: "Asia/Taipei" }) })}
          </p>
        </div>
        <Button type="button" variant="outline" disabled={dismiss.isPending} onClick={() => dismiss.mutate(summary.until)}>
          {t("acknowledge")}
        </Button>
      </div>
      {dismiss.isError ? <p role="alert" className="text-sm text-destructive">{t("dismissError")}</p> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t("changes")}</h3>
          {summary.activity.length ? (
            <ul className="divide-y rounded-md border bg-background px-3">
              {summary.activity.map((event, index) => (
                <li key={`${event.at}-${event.type}-${index}`} className="flex flex-wrap items-center justify-between gap-x-3 py-2 text-sm">
                  <span className="break-words">
                    {event.item_id ? <Link className="font-medium hover:underline" href={`/items/${event.item_id}`}>{event.name}</Link> : event.name}
                    <span className="ml-2 text-muted-foreground">{t(`activity.${event.type}`)}</span>
                  </span>
                  <time className="tabular-nums text-muted-foreground" dateTime={event.at}>
                    {f.dateTime(new Date(event.at), { dateStyle: "short", timeZone: "Asia/Taipei" })}
                  </time>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{t("noChanges")}</p>}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t("todos")}</h3>
          {todoLinks.length ? (
            <ul className="divide-y rounded-md border bg-background px-3">
              {todoLinks.map(([kind, href]) => (
                <li key={kind}>
                  <Link href={href} className="flex min-h-11 items-center justify-between gap-2 text-sm hover:underline">
                    <span className="tabular-nums">{t(`todo.${kind}`, { count: summary.todos[kind as keyof typeof TODO_LINKS] })}</span>
                    <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{t("noTodos")}</p>}
        </section>
      </div>
    </Card>
  )
}
