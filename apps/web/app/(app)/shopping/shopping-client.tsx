"use client"

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"
import { AddToShoppingButton } from "@/components/shopping/add-to-shopping-button"
import { SettlementPanel } from "@/components/shopping/settlement-panel"
import { ShoppingBudgetPanel, ShoppingFrequentPanel } from "@/components/shopping/shopping-budget"
import { ShoppingEntryRow, shoppingRowGrid } from "@/components/shopping/shopping-entry-row"
import { ShoppingQuickAdd } from "@/components/shopping/shopping-quick-add"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { changeShopping } from "@/lib/api/shopping"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useGroups } from "@/lib/hooks/use-groups"
import { useShopping } from "@/lib/hooks/use-shopping"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 20
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const selectClass = "h-11 max-w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"

function ShoppingPagination({ label, offset, hasMore, update }: {
  label: string
  offset: number
  hasMore: boolean
  update: (offset: number) => void
}) {
  const t = useTranslations("shopping")
  if (offset === 0 && !hasMore) return null
  return (
    <nav aria-label={label} className="flex items-center justify-end gap-2">
      <Button type="button" variant="outline" onClick={() => update(offset - PAGE_SIZE)} disabled={offset === 0}>{t("previous")}</Button>
      <Button type="button" variant="outline" onClick={() => update(offset + PAGE_SIZE)} disabled={!hasMore}>{t("next")}</Button>
    </nav>
  )
}

export function ShoppingClient() {
  const t = useTranslations("shopping")
  const tp = useTranslations("shoppingPlus")
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const token = useAccessToken()
  const qc = useQueryClient()
  const paramItem = params.get("item") ?? ""
  const initialFocus = UUID.test(paramItem) ? paramItem : undefined
  const [selected, setSelected] = useState<string>()
  const focus = selected ?? initialFocus
  // 分頁、範圍與商店放在網址：重新整理或分享連結都回到同一個畫面
  const history = params.get("tab") === "history"
  const paramScope = params.get("scope") ?? "all"
  const scope = paramScope === "personal" || UUID.test(paramScope) ? paramScope : "all"
  const store = params.get("store") ?? ""
  const [offset, setOffset] = useState(0)
  const [suggestionsOffset, setSuggestionsOffset] = useState(0)
  const [receivingAll, setReceivingAll] = useState(false)
  const groups = useGroups().data ?? []
  const readOnly = useReadOnly()
  const scopeGroup = groups.find((group) => group.id === scope)
  const canAdd = !readOnly && scopeGroup?.my_role !== "viewer"
  const shopping = useShopping({ history, scope, item: focus, offset, suggestionsOffset, store })
  const data = shopping.data
  const receivable = (data?.entries ?? []).filter((entry) => entry.available_actions.includes("receive"))

  function setFilters(next: Record<string, string | null>) {
    const query = new URLSearchParams(params.toString())
    for (const [key, value] of Object.entries(next)) {
      if (value) query.set(key, value)
      else query.delete(key)
    }
    const text = query.toString()
    router.replace((text ? `${pathname}?${text}` : pathname) as never, { scroll: false })
    setOffset(0)
    setSuggestionsOffset(0)
  }

  async function receiveAll() {
    setReceivingAll(true)
    const results = await Promise.allSettled(receivable.map((entry) => changeShopping(entry.id, {
      action: "receive", version: entry.version, unit: "", request_id: crypto.randomUUID(),
    }, token)))
    const failed = results.filter((result) => result.status === "rejected").length
    const done = results.length - failed
    for (const key of ["shopping", "home", "items", "stats", "batches", "item-history", "inventory", "settlement", "notifications"]) {
      void qc.invalidateQueries({ queryKey: [key] })
    }
    setReceivingAll(false)
    if (failed) toast.error(t("receivedSome", { done, failed }))
    else toast.success(t("receivedAll", { count: done }))
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={history ? "history" : "active"} onValueChange={(value) => {
          setFilters({ tab: value === "history" ? "history" : null, store: null })
        }}>
          <TabsList aria-label={t("title")} className="h-auto">
            <TabsTrigger value="active" className="min-h-11">{t("active")}</TabsTrigger>
            <TabsTrigger value="history" className="min-h-11">{t("history")}</TabsTrigger>
          </TabsList>
        </Tabs>
        {groups.length ? (
          <select aria-label={t("scope")} className={selectClass} value={scope}
            onChange={(event) => setFilters({ scope: event.target.value === "all" ? null : event.target.value, store: null })}>
            <option value="all">{t("all")}</option>
            <option value="personal">{t("personal")}</option>
            {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        ) : null}
        {store || data?.stores?.length ? (
          <select aria-label={tp("store")} className={selectClass} value={store}
            onChange={(event) => setFilters({ store: event.target.value || null })}>
            <option value="">{tp("allStores")}</option>
            {Array.from(new Set([...(data?.stores ?? []), ...(store ? [store] : [])])).map((name) => (
              <option value={name} key={name}>{name}</option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0 space-y-4">
          {canAdd && !history ? (
            <ShoppingQuickAdd scope={scope} groups={groups} onAdded={(entry) => {
              setSelected(entry.item_id ?? undefined)
              setOffset(0)
            }} />
          ) : null}

          <section className="space-y-2" aria-labelledby="shopping-entries">
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
              <h2 id="shopping-entries" className="text-sm font-semibold">{t(history ? "history" : "active")}</h2>
              {!history && receivable.length > 1 ? (
                <Button type="button" variant="outline" size="sm" disabled={receivingAll} onClick={() => void receiveAll()}>
                  {t("receiveAll", { count: receivable.length })}
                </Button>
              ) : null}
            </div>
            {shopping.isPending ? <BlockLoading rows={4} label={t("loading")} /> : null}
            {shopping.isError ? <BlockError error={shopping.error} onRetry={() => void shopping.refetch()} /> : null}
            {data && data.entries.length === 0 ? (
              <BlockEmpty>{t(history ? "emptyHistory" : "emptyActive")}</BlockEmpty>
            ) : null}
            {data?.entries.length ? (
              <div className="rounded-lg border bg-card">
                <div aria-hidden className={cn(shoppingRowGrid, "hidden border-b px-4 py-2 text-xs text-muted-foreground lg:grid")}>
                  <span className="[grid-area:name]">{t("columns.item")}</span>
                  <span className="[grid-area:meta]">{t("columns.detail")}</span>
                  <span className="text-right [grid-area:qty]">{t("columns.quantity")}</span>
                </div>
                <ul className="divide-y">
                  {data.entries.map((entry) => (
                    <li key={entry.id}>
                      <ShoppingEntryRow entry={entry} focused={entry.item_id === focus} showScope={scope === "all" && groups.length > 0} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {data ? (
              <ShoppingPagination label={t(history ? "history" : "active")} offset={offset} hasMore={data.has_more} update={setOffset} />
            ) : null}
          </section>
        </div>

        <div className="min-w-0 space-y-6">
          {!history && data ? (
            <section className="space-y-2" aria-labelledby="shopping-suggestions">
              <h2 id="shopping-suggestions" className="flex min-h-11 items-center text-sm font-semibold">{t("suggestions")}</h2>
              {data.suggestions.length ? (
                <ul className="divide-y rounded-lg border bg-card">
                  {data.suggestions.map((item) => {
                    const low = item.min_quantity != null && item.quantity < item.min_quantity
                    return (
                      <li key={item.item_id}
                        className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2", item.item_id === focus && !item.active && "bg-accent/60")}>
                        <div className="min-w-0 text-sm">
                          <Link href={`/items/${item.item_id}` as never} className="break-words font-medium hover:underline">{item.item_name}</Link>
                          <p className="tabular-nums text-muted-foreground">
                            {t("stock", { quantity: item.quantity, unit: item.unit }).trim()}
                            {low ? ` · ${t("suggestedAmount", { count: item.suggested_quantity, unit: item.unit }).trim()}` : ""}
                            {item.days_left != null ? ` · ${item.days_left > 0 ? t("daysLeft", { count: item.days_left }) : t("almostGone")}` : ""}
                          </p>
                        </div>
                        {item.active ? <p className="text-sm text-muted-foreground">{t("alreadyAdded")}</p>
                          : item.can_add ? <AddToShoppingButton itemId={item.item_id} onlyIfLow={low} /> : null}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("emptySuggestions")}</p>
              )}
              <ShoppingPagination label={t("suggestions")} offset={suggestionsOffset}
                hasMore={data.suggestions_has_more} update={setSuggestionsOffset} />
            </section>
          ) : null}

          <div className="divide-y border-y">
            <ShoppingBudgetPanel scope={scope} name={scopeGroup?.name ?? t("personal")} />
            <ShoppingFrequentPanel scope={scope} />
            <SettlementPanel groups={groups} scope={scope} />
          </div>
        </div>
      </div>
    </>
  )
}
