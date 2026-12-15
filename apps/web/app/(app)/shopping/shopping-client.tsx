"use client"

import Link from "next/link"
import { AlertCircle, ShoppingBasket } from "lucide-react"
import { useSearchParams } from "next/navigation"
import { useState } from "react"
import { useTranslations } from "next-intl"

import { AddToShoppingButton } from "@/components/shopping/add-to-shopping-button"
import { ManualShoppingDialog } from "@/components/shopping/manual-shopping-dialog"
import { SettlementPanel } from "@/components/shopping/settlement-panel"
import { ShoppingBudgetPanel, ShoppingFrequentPanel } from "@/components/shopping/shopping-budget"
import { ShoppingEntryCard } from "@/components/shopping/shopping-entry-card"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useGroups } from "@/lib/hooks/use-groups"
import { useShopping } from "@/lib/hooks/use-shopping"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 20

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
  const paramItem = params.get("item") ?? ""
  const initialFocus = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(paramItem) ? paramItem : undefined
  const [selected, setSelected] = useState<string>()
  const focus = selected ?? initialFocus
  const [history, setHistory] = useState(false)
  const [scope, setScope] = useState("all")
  const [store, setStore] = useState("")
  const [offset, setOffset] = useState(0)
  const [suggestionsOffset, setSuggestionsOffset] = useState(0)
  const groups = useGroups().data ?? []
  const readOnly = useReadOnly()
  const scopeGroup = groups.find((group) => group.id === scope)
  const scopeRole = scopeGroup?.my_role
  const shopping = useShopping({ history, scope, item: focus, offset, suggestionsOffset, store })
  const data = shopping.data

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Tabs value={history ? "history" : "active"} onValueChange={(value) => {
            setHistory(value === "history")
            setStore("")
            setOffset(0)
          }}>
            <TabsList aria-label={t("title")} className="h-auto">
              <TabsTrigger value="active" className="min-h-11">{t("active")}</TabsTrigger>
              <TabsTrigger value="history" className="min-h-11">{t("history")}</TabsTrigger>
            </TabsList>
          </Tabs>
          <Label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{t("scope")}</span>
            <select className="min-h-11 max-w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring"
              value={scope} onChange={(event) => {
                setScope(event.target.value)
                setStore("")
                setOffset(0)
                setSuggestionsOffset(0)
              }}>
              <option value="all">{t("all")}</option>
              <option value="personal">{t("personal")}</option>
              {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </Label>
          {store || data?.stores?.length ? (
            <Label className="block space-y-1">
              <span className="text-xs text-muted-foreground">{tp("store")}</span>
              <select value={store} onChange={(event) => { setStore(event.target.value); setOffset(0) }}
                className="min-h-11 max-w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">{tp("allStores")}</option>
                {Array.from(new Set([...(data?.stores ?? []), ...(store ? [store] : [])])).map((name) => (
                  <option value={name} key={name}>{name}</option>
                ))}
              </select>
            </Label>
          ) : null}
        </div>
        {!readOnly && !history && scopeRole !== "viewer" ? (
          <ManualShoppingDialog scope={scope} groups={groups} onAdded={(entry) => {
            setSelected(entry.item_id ?? undefined)
            if (scope !== "all") setScope(entry.household_id ?? "personal")
            setStore("")
            setOffset(0)
            setSuggestionsOffset(0)
          }} />
        ) : null}
      </div>

      <div className="divide-y rounded-lg border bg-card">
        <ShoppingBudgetPanel scope={scope} name={scopeGroup?.name ?? t("personal")} />
        <ShoppingFrequentPanel scope={scope} />
        <SettlementPanel groups={groups} scope={scope} />
      </div>

      {shopping.isPending ? (
        <div className="space-y-3" role="status">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : null}
      {shopping.isError ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertDescription className="space-y-3">
            <p>{t("loadError")}</p>
            <Button type="button" variant="outline" onClick={() => void shopping.refetch()}>{t("retry")}</Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {data ? (
        <div className={cn("grid gap-6", !history && "lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]")}>
          <section className={cn("space-y-3", !history && focus && !data.entries.some((entry) => entry.item_id === focus) && "order-2 lg:order-none")}
            aria-labelledby="shopping-entries">
            <h2 id="shopping-entries" className="text-sm font-semibold">{t(history ? "history" : "active")}</h2>
            {data.entries.length ? (
              <ul className="space-y-3">
                {data.entries.map((entry) => (
                  <li key={entry.id}><ShoppingEntryCard entry={entry} focused={entry.item_id === focus} /></li>
                ))}
              </ul>
            ) : (
              <Card className="flex items-start gap-3 p-4 text-sm text-muted-foreground">
                <ShoppingBasket className="size-5 shrink-0" aria-hidden />
                <p>{t(history ? "emptyHistory" : "emptyActive")}</p>
              </Card>
            )}
            <ShoppingPagination label={t(history ? "history" : "active")} offset={offset} hasMore={data.has_more} update={setOffset} />
          </section>
          {!history ? (
            <section className="space-y-3" aria-labelledby="shopping-suggestions">
              <h2 id="shopping-suggestions" className="text-sm font-semibold">{t("suggestions")}</h2>
              {data.suggestions.length ? (
                <ul className="space-y-3">
                  {data.suggestions.map((item) => {
                    const low = item.min_quantity != null && item.quantity < item.min_quantity
                    return (
                      <li key={item.item_id}>
                        <Card className={cn("space-y-3 p-4", item.item_id === focus && !item.active && "border-primary bg-primary/5")}>
                          <div className="min-w-0 space-y-1 text-sm">
                            <Link href={`/items/${item.item_id}`} className="break-words font-semibold hover:underline">{item.item_name}</Link>
                            <p className="text-muted-foreground">{item.scope_name ?? t("personal")}</p>
                            <p className="tabular-nums text-muted-foreground">
                              {t("stock", { quantity: item.quantity, unit: item.unit })}
                              {low ? ` · ${t("suggestedAmount", { count: item.suggested_quantity, unit: item.unit })}` : ""}
                            </p>
                          </div>
                          {item.active ? <p className="text-sm text-muted-foreground">{t("alreadyAdded")}</p>
                            : item.can_add ? <AddToShoppingButton itemId={item.item_id} onlyIfLow={low} /> : null}
                        </Card>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <Card className="p-4 text-sm text-muted-foreground">{t("emptySuggestions")}</Card>
              )}
              <ShoppingPagination label={t("suggestions")} offset={suggestionsOffset}
                hasMore={data.suggestions_has_more} update={setSuggestionsOffset} />
            </section>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
