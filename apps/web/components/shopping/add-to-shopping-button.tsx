"use client"

import Link from "next/link"
import { ListPlus, Loader2 } from "lucide-react"
import { useRef } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { getApiErrorDetail } from "@/lib/api/client"
import type { ShoppingCreate } from "@/lib/api/shopping"
import { useAddToShopping, useShopping } from "@/lib/hooks/use-shopping"

interface Props {
  itemId: string
  quantity?: number
  onlyIfLow?: boolean
  className?: string
}

export function ItemShoppingAction({ itemId }: { itemId: string }) {
  const t = useTranslations("shopping")
  const shopping = useShopping({
    item: itemId, scope: "all", history: false, offset: 0, suggestionsOffset: 0,
  })
  const entry = shopping.data?.entries.find(row => row.item_id === itemId)
  if (shopping.isPending) return <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>
  if (shopping.isError) return <Button variant="outline" onClick={() => void shopping.refetch()}>{t("loadError")} {t("retry")}</Button>
  if (!entry) return <AddToShoppingButton itemId={itemId} />
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span>{t("alreadyAdded")} · {t(`status.${entry.status}`)}</span>
    <Button asChild variant="outline">
      <Link href={{ pathname: "/shopping", query: { item: itemId } }}>{t("viewEntry")}</Link>
    </Button>
  </div>
}

export function AddToShoppingButton({ itemId, quantity, onlyIfLow, className }: Props) {
  const t = useTranslations("shopping")
  const add = useAddToShopping()
  const lastRequest = useRef<ShoppingCreate | null>(null)

  function submit() {
    if (add.isPending) return
    const last = lastRequest.current
    const command = {
      item_id: itemId, unit: "", quantity, only_if_low: onlyIfLow ?? false,
      request_id: last && last.item_id === itemId && last.quantity === quantity && last.only_if_low === (onlyIfLow ?? false)
        ? last.request_id : crypto.randomUUID(),
    }
    lastRequest.current = command
    add.mutate(command, {
      onSuccess: () => toast.success(t("added")),
      onError: (error) => toast.error(t(
        getApiErrorDetail(error) === "shopping_stock_recovered" ? "stockRecovered" : "addError",
      )),
    })
  }

  if (add.isSuccess) {
    return (
      <Button asChild variant="outline" className={className}>
        <Link href={{ pathname: "/shopping", query: { item: itemId } }}>{t("viewEntry")}</Link>
      </Button>
    )
  }
  return (
    <Button type="button" variant="outline" onClick={submit} disabled={add.isPending} className={className}>
      {add.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <ListPlus aria-hidden />}
      {t("add")}
    </Button>
  )
}
