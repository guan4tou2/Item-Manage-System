"use client"

import { SiteBrand } from "@/components/common/site-brand"
import { Check } from "lucide-react"
import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { getPublicList, isPublicHttpLink, PublicListError, type PublicList } from "@/lib/api/public-list"
import { formatCurrency } from "@/lib/format/currency"
import { formatDateRange } from "@/lib/format/date"
import { cn } from "@/lib/utils"

type State = { kind: "loading" | "missing" | "invalid" | "error" } | { kind: "success"; list: PublicList }

export function PublicListClient() {
  const t = useTranslations("publicList")
  const tk = useTranslations("lists.kind")
  const locale = useLocale()
  const [state, setState] = useState<State>({ kind: "loading" })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let controller: AbortController | undefined
    let current = 0
    const load = async () => {
      controller?.abort()
      controller = new AbortController()
      const signal = controller.signal
      const request = ++current
      const token = window.location.hash.slice(1)
      if (!token) { setState({ kind: "missing" }); return }
      setState({ kind: "loading" })
      try {
        const list = await getPublicList(token, signal)
        if (!signal.aborted && request === current) setState({ kind: "success", list })
      } catch (error) {
        if (!signal.aborted && request === current) setState({ kind: error instanceof PublicListError && error.status === 404 ? "invalid" : "error" })
      }
    }
    void load()
    window.addEventListener("hashchange", load)
    return () => { controller?.abort(); window.removeEventListener("hashchange", load) }
  }, [attempt])

  const list = state.kind === "success" ? state.list : null
  const done = list?.entries.filter((entry) => entry.is_done).length ?? 0

  return <main className="mx-auto min-h-dvh w-full max-w-2xl space-y-6 px-4 py-8 text-sm sm:px-6 sm:py-12 [overflow-wrap:anywhere]">
    <SiteBrand className="max-w-full print:hidden" />
    <div aria-live="polite" aria-busy={state.kind === "loading"}>
      {state.kind === "loading" ? <div role="status" aria-label={t("loading")} className="space-y-4"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-32 w-full" /></div>
        : list ? <div className="min-w-0 space-y-6 break-words">
          <header className="space-y-2">
            <h1 className="text-2xl font-semibold leading-snug">{list.title}</h1>
            <p className="tabular-nums text-muted-foreground">
              {[
                tk(list.kind),
                list.start_date || list.end_date ? formatDateRange(list.start_date, list.end_date, locale) : null,
                list.entries.length ? t("progress", { done, count: list.entries.length }) : null,
                list.currency && "budget" in list && list.budget != null ? t("budget", { amount: formatCurrency(list.budget, list.currency, locale) }) : null,
              ].filter(Boolean).join(" · ")}
            </p>
            {list.description ? <p className="whitespace-pre-wrap">{list.description}</p> : null}
          </header>
          {!list.entries.length ? <p className="text-muted-foreground">{t("empty")}</p> : <ul className="divide-y border-y">
            {list.entries.map((entry, index) => {
              const meta = [
                entry.quantity != null && entry.quantity > 1 ? `×${entry.quantity}` : null,
                list.currency && "price" in entry && entry.price != null ? formatCurrency(entry.price, list.currency, locale) : null,
              ].filter(Boolean)
              return <li key={index} className="flex min-w-0 items-start gap-3 py-3">
                <span aria-hidden className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm border", entry.is_done && "border-primary bg-primary text-primary-foreground")}>
                  {entry.is_done ? <Check className="size-3.5" /> : null}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className={cn("font-medium", entry.is_done && "text-muted-foreground line-through")}>
                    {entry.name}
                    <span className="sr-only">（{entry.is_done ? t("done") : t("pending")}）</span>
                  </p>
                  {meta.length ? <p className="tabular-nums text-muted-foreground">{meta.join(" · ")}</p> : null}
                  {entry.note ? <p className="whitespace-pre-wrap text-muted-foreground">{entry.note}</p> : null}
                  {entry.link ? (isPublicHttpLink(entry.link)
                    ? <a className="inline-flex min-h-11 items-center text-primary underline" href={entry.link} target="_blank" rel="noopener noreferrer nofollow">{entry.link}</a>
                    : <p>{entry.link}</p>) : null}
                </div>
              </li>
            })}
          </ul>}
          <p className="text-xs text-muted-foreground">{t("readonly")}</p>
        </div> : <div className="space-y-3">
          <h1 className="text-2xl font-semibold leading-snug">{t(state.kind)}</h1>
          {state.kind !== "error" ? <p className="text-muted-foreground">{t(state.kind === "missing" ? "missingHelp" : "invalidHelp")}</p> : null}
          {state.kind === "error" ? <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>{t("retry")}</Button> : null}
        </div>}
    </div>
  </main>
}
