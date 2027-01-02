"use client"

import { useState } from "react"
import { useFormatter, useTranslations } from "next-intl"
import { toast } from "sonner"

import { BlockError } from "@/components/common/block-state"
import { AddToShoppingButton } from "@/components/shopping/add-to-shopping-button"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useFrequentShopping, useShoppingBudget } from "@/lib/hooks/use-shopping"

function taipeiMonth() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date()).slice(0, 7)
}

export function ShoppingBudgetPanel({ scope, name }: { scope: string; name: string }) {
  const t = useTranslations("shoppingPlus")
  const common = useTranslations("shopping")
  const format = useFormatter()
  const [expanded, setExpanded] = useState(false)
  const [month, setMonth] = useState(taipeiMonth)
  const [currency, setCurrency] = useState("TWD")
  const [amount, setAmount] = useState("")
  const { query, save } = useShoppingBudget(scope, `${month}-01`, currency, expanded && !!month && /^[A-Z]{3}$/.test(currency))
  const value = query.data
  const money = (number: string | number) => format.number(Number(number), { style: "currency", currency })
  return (
    <div className="has-[details[open]]:pb-4">
      <details className="group/panel" onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium text-foreground hover:text-primary after:text-muted-foreground after:content-['＋'] group-open/panel:after:content-['−']">{t("budget")} · {name}</summary>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Label className="space-y-2">
              <span>{t("month")}</span>
              <Input className="min-h-11" type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
            </Label>
            <Label className="space-y-2">
              <span>{t("currency")}</span>
              <Input className="w-24 min-h-11" value={currency} maxLength={3} onChange={(event) => setCurrency(event.target.value.toUpperCase())} />
            </Label>
          </div>
          {query.isError ? <BlockError error={query.error} onRetry={() => void query.refetch()} /> : null}
          {value ? (
            <>
              <dl className="grid grid-cols-2 gap-3 text-sm tabular-nums ">
                <div><dt className="text-muted-foreground">{t("budget")}</dt><dd className="font-semibold">{value.amount == null ? t("noBudget") : money(value.amount)}</dd></div>
                <div><dt className="text-muted-foreground">{t("spent")}</dt><dd className="font-semibold">{money(value.spent)}</dd></div>
                <div><dt className="text-muted-foreground">{t("refunds")}</dt><dd className="font-semibold">{money(value.refunds)}</dd></div>
                <div><dt className="text-muted-foreground">{t("remaining")}</dt><dd className="font-semibold">
                  {value.amount == null ? "—" : money(Number(value.amount) - Number(value.spent) + Number(value.refunds))}
                </dd></div>
              </dl>
              {value.excluded_prices ? <p className="text-sm text-muted-foreground">{t("hiddenExcluded")}</p> : null}
              {value.can_edit ? (
                <form method="post" className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
                  event.preventDefault()
                  save.mutate(amount, {
                    onSuccess: () => { setAmount(""); toast.success(t("saved")) },
                    onError: () => toast.error(common("actionError")),
                  })
                }}>
                  <Label className="space-y-2">
                    <span>{t("newBudget")}</span>
                    <Input className="min-h-11 w-40" type="number" min={0} max={9999999999.99} step="0.01"
                      required value={amount} onChange={(event) => setAmount(event.target.value)} />
                  </Label>
                  <Button type="submit" disabled={save.isPending}>{t("saveBudget")}</Button>
                </form>
              ) : null}
            </>
          ) : null}
        </div>
      </details>
    </div>
  )
}

export function ShoppingFrequentPanel({ scope }: { scope: string }) {
  const t = useTranslations("shoppingPlus")
  const [expanded, setExpanded] = useState(false)
  const frequent = useFrequentShopping(scope, expanded)
  return (
    <div className="has-[details[open]]:pb-4">
      <details className="group/panel" onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium text-foreground hover:text-primary after:text-muted-foreground after:content-['＋'] group-open/panel:after:content-['−']">{t("frequent")}</summary>
        {frequent.isError ? <BlockError error={frequent.error} onRetry={() => void frequent.refetch()} /> : null}
        {frequent.data && !frequent.data.length ? <p className="text-sm text-muted-foreground">{t("noFrequent")}</p> : null}
        {frequent.data?.length ? (
          <ul className="divide-y">
            {frequent.data.map((item) => (
              <li key={item.item_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-words text-sm">
                  <span className="font-medium">{item.item_name}</span>
                  <span className="ml-2 text-muted-foreground tabular-nums">{t("purchaseCount", { count: item.receipts })}</span>
                </span>
                {item.can_add ? <AddToShoppingButton itemId={item.item_id} /> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </details>
    </div>
  )
}
