"use client"

import Link from "next/link"
import { ChevronDown, History } from "lucide-react"
import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useFormatter, useTranslations } from "next-intl"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ApiError, getApiErrorDetail } from "@/lib/api/client"
import { listDrafts } from "@/lib/api/ai-drafts"
import { useAccessToken } from "@/lib/auth/use-auth"
import type { ShoppingAction, ShoppingChange, ShoppingEntry, ShoppingEvent } from "@/lib/api/shopping"
import { useChangeShopping, useShoppingEvents, useShoppingPrices } from "@/lib/hooks/use-shopping"
import { cn } from "@/lib/utils"

type DialogAction = "purchase" | "receive" | "cancel" | "store" | "substitute" | "return" | "sync_unit"
const dialogActions: ShoppingAction[] = ["purchase", "receive", "cancel", "store", "substitute", "return", "sync_unit"]
const additionalActions: ShoppingAction[] = ["store", "out_of_stock", "substitute", "return", "sync_unit"]

function PurchaseReceiptPicker({ value, onChange }: {
  value: string
  onChange: (id: string, amount?: string, store?: string, currency?: string, quantity?: number) => void
}) {
  const t = useTranslations("shoppingPlus")
  const token = useAccessToken()
  const [enabled, setEnabled] = useState(false)
  const drafts = useQuery({
    queryKey: ["ai-drafts", "shopping-ready"],
    queryFn: () => listDrafts({ status: "ready", limit: 100 }, token),
    enabled: enabled && token !== null,
  })
  const receipts = drafts.data?.items.filter((draft) => draft.source === "receipt") ?? []
  return (
    <details onToggle={(event) => setEnabled(event.currentTarget.open)} className="rounded-md border p-2">
      <summary className="min-h-9 cursor-pointer text-sm font-medium">{t("linkReceipt")}</summary>
      <Label className="block">
        <span className="sr-only">{t("linkReceipt")}</span>
        <select className="min-h-11 w-full rounded-md border bg-background px-2 text-sm" value={value}
          onChange={(event) => {
            const selected = receipts.find((draft) => draft.id === event.target.value)
            const data = selected?.payload
            onChange(event.target.value, data?.receipt_item?.subtotal ?? undefined, data?.receipt?.merchant ?? undefined,
              data?.receipt?.currency ?? undefined, data?.receipt_item?.quantity)
          }}>
          <option value="">{t("noReceipt")}</option>
          {receipts.map((draft) => (
            <option key={draft.id} value={draft.id}>
              {[draft.payload?.receipt?.merchant, draft.payload?.ai?.name, draft.payload?.receipt_item?.subtotal].filter(Boolean).join(" · ") || draft.id}
            </option>
          ))}
        </select>
      </Label>
      {drafts.isError ? <span role="alert" className="block text-sm text-destructive">{t("receiptError")}</span> : null}
      {drafts.data && receipts.length === 0 ? <span className="block text-sm text-muted-foreground">{t("noReceiptDrafts")}</span> : null}
      <Link className="inline-flex min-h-11 items-center text-sm text-primary hover:underline" href="/items/drafts">{t("openDrafts")}</Link>
    </details>
  )
}

function PriceHistory({ id }: { id: string }) {
  const t = useTranslations("shoppingPlus")
  const f = useFormatter()
  const [open, setOpen] = useState(false)
  const prices = useShoppingPrices(id, open)
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="rounded-md border">
      <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm">{t("priceHistory")}</summary>
      {prices.isError ? <p className="px-3 pb-2 text-sm">{t("priceLoadError")}</p> : null}
      {prices.data?.length === 0 ? <p className="px-3 pb-2 text-sm text-muted-foreground">{t("noPrices")}</p> : null}
      {prices.data?.length ? (
        <ul className="divide-y px-3">
          {prices.data.map((price, index) => (
            <li key={`${price.bought_at}-${index}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm tabular-nums">
              <span>{price.store ?? t("unknownStore")} · {f.dateTime(new Date(price.bought_at), { dateStyle: "short", timeZone: "Asia/Taipei" })}</span>
              <span>{f.number(Number(price.amount) / price.quantity, { style: "currency", currency: price.currency })}{price.unit ? ` / ${price.unit}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  )
}

function EntryEvents({ id, onReturn }: { id: string; onReturn: (event: ShoppingEvent) => void }) {
  const t = useTranslations("shopping")
  const f = useFormatter()
  const tp = useTranslations("shoppingPlus")
  const [open, setOpen] = useState(false)
  const events = useShoppingEvents(id, open)

  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="rounded-md border">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 text-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <History className="size-4" aria-hidden />
        {t("events")}
        <ChevronDown className="ml-auto size-4" aria-hidden />
      </summary>
      {events.isPending ? <p className="px-3 pb-3 text-sm">{t("loading")}</p> : null}
      {events.isError ? (
        <Button className="mx-3 mb-3" type="button" variant="outline" onClick={() => void events.refetch()}>{t("retry")}</Button>
      ) : null}
      {events.data ? (
        <ol className="divide-y border-t px-3">
          {events.data.map((event) => (
            <li key={event.id} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm">
              <span>{event.actor_name} · {additionalActions.includes(event.action as ShoppingAction) ? tp(`event.${event.action}`) : t(`event.${event.action}`)}
                {event.quantity != null ? <span className="tabular-nums"> · {event.quantity}</span> : null}
                {event.store ? ` · ${event.store}` : ""}
                {event.amount != null && event.currency ? ` · ${f.number(Number(event.amount), { style: "currency", currency: event.currency })}` : ""}
                {event.note ? ` · ${event.note}` : ""}
                {event.receipt_id ? (
                  <Link className="ml-2 text-primary hover:underline" href={`/items/drafts/receipts/${event.receipt_id}`}>{tp("receipt")}</Link>
                ) : null}
                {event.expiry_date ? <span className="tabular-nums"> · {event.expiry_date}</span> : null}
              </span>
              <time className="text-muted-foreground tabular-nums" dateTime={event.created_at}>
                {f.dateTime(new Date(event.created_at), { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Taipei" })}
              </time>
              {(event.returnable_quantity ?? 0) > 0 || Number(event.refundable_amount) > 0 ? (
                <Button type="button" variant="outline" className="basis-full sm:basis-auto" onClick={() => onReturn(event)}>
                  {tp("action.return")}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </details>
  )
}

export function ShoppingEntryCard({ entry, focused }: { entry: ShoppingEntry; focused: boolean }) {
  const t = useTranslations("shopping")
  const tp = useTranslations("shoppingPlus")
  const f = useFormatter()
  const change = useChangeShopping(entry.id)
  const [dialog, setDialog] = useState<DialogAction | null>(null)
  const [quantity, setQuantity] = useState("")
  const [expiry, setExpiry] = useState("")
  const [price, setPrice] = useState("")
  const [currency, setCurrency] = useState("TWD")
  const [store, setStore] = useState("")
  const [substituteName, setSubstituteName] = useState("")
  const [substituteUnit, setSubstituteUnit] = useState("")
  const [draft, setDraft] = useState("")
  const [returnEvent, setReturnEvent] = useState<ShoppingEvent | null>(null)
  const [dialogVersion, setDialogVersion] = useState(entry.version)
  const lastRequest = useRef<ShoppingChange | null>(null)
  const remaining = entry.requested_quantity - entry.received_quantity
  const stagedPartial = entry.status === "purchased" && (entry.pending_quantity ?? 0) < remaining
  const terminal = entry.status === "received" || entry.status === "cancelled"
  const primary = entry.available_actions[0]
  const otherActions = entry.available_actions.slice(1)

  function submit(action: ShoppingAction, version = entry.version) {
    if (change.isPending) return
    const physical = ["purchase", "return", "sync_unit", "substitute"].includes(action)
    const unitQuantity = physical && quantity ? Number(quantity) : undefined
    const amount = (action === "purchase" || action === "return") && price ? price : undefined
    const expiryDate = action === "purchase" && expiry ? expiry : undefined
    const last = lastRequest.current
    const fields = {
      action, version, quantity: unitQuantity, expiry_date: expiryDate, amount,
      currency: amount && action === "purchase" ? currency : undefined,
      store: ["purchase", "store"].includes(action) ? store : undefined,
      item_name: action === "substitute" ? substituteName.trim() : undefined,
      unit: action === "substitute" ? substituteUnit.trim() : "",
      related_event_id: action === "return" ? returnEvent?.id : undefined,
      receipt_draft_id: action === "purchase" && draft ? draft : undefined,
    }
    const requestId = last && Object.entries(fields).every(([key, value]) =>
      last[key as keyof ShoppingChange] === value) ? last.request_id : crypto.randomUUID()
    const command = { ...fields, request_id: requestId }
    lastRequest.current = command
    change.mutate(command, {
      onSuccess: () => {
        setDialog(null)
        toast.success(t(action === "receive" ? "received" : "updated"))
      },
      onError: (error) => {
        const detail = getApiErrorDetail(error)
        if (error instanceof ApiError && error.status === 409) setDialog(null)
        if (detail === "shopping_receipt_unavailable") {
          toast.error(tp("receiptUnavailable"))
          return
        }
        if (action === "return" && (detail === "shopping_return_stock_changed" || detail === "quantity_reserved_by_loans" || detail === "insufficient_quantity")) {
          toast.error(tp("returnUnavailable"))
          return
        }
        toast.error(t(detail === "shopping_batch_mode_changed" ? "batchModeChanged"
          : error instanceof ApiError && error.status === 409 ? "entryChanged" : "actionError"))
      },
    })
  }

  const actionLabel = (action: ShoppingAction) => additionalActions.includes(action) ? tp(`action.${action}`) : t(`action.${action}`)

  function choose(action: ShoppingAction, event?: ShoppingEvent) {
    if (dialogActions.includes(action)) {
      setQuantity(action === "return" || action === "substitute" ? "" : String(remaining))
      setExpiry("")
      setPrice("")
      setStore(entry.store ?? "")
      setDraft("")
      setSubstituteName("")
      setSubstituteUnit(entry.unit)
      setReturnEvent(event ?? null)
      setDialogVersion(entry.version)
      setDialog(action as DialogAction)
    } else {
      submit(action)
    }
  }

  return (
    <Card className={cn("space-y-3 p-4", focused && "border-primary bg-primary/5")}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <h3 className="break-words text-sm font-semibold">
            {entry.item_id ? <Link className="hover:underline" href={`/items/${entry.item_id}`}>{entry.item_name}</Link> : entry.item_name}
          </h3>
          <p className="text-sm text-muted-foreground">
            {entry.scope_name ?? t("personal")}{entry.store ? ` · ${entry.store}` : ""}
            {entry.assignee_name ? ` · ${t("assignee", { name: entry.assignee_name })}` : ""}
          </p>
        </div>
        <Badge variant="secondary" className={cn(entry.status === "purchased" && "bg-primary/10 text-foreground")}>
          {entry.out_of_stock && !terminal ? tp("outOfStock") : t(stagedPartial ? "status.purchasedPartial" : `status.${entry.status}`)}
        </Badge>
      </div>
      <p className="text-sm tabular-nums">
        {t("progress", { received: entry.received_quantity, requested: entry.requested_quantity, unit: entry.unit })}
        {entry.pending_quantity != null && !terminal ? (
          <span className="ml-2 text-muted-foreground">
            {t("pending", { count: entry.pending_quantity, unit: entry.unit })}
            {entry.pending_expiry_date ? ` · ${t("expiry")} ${entry.pending_expiry_date}` : ""}
            {entry.pending_price != null && entry.pending_currency ? ` · ${f.number(Number(entry.pending_price), { style: "currency", currency: entry.pending_currency })}` : ""}
          </span>
        ) : null}
      </p>
      {entry.unlisted ? <p className="text-sm text-muted-foreground">{tp("createsAtReceipt")}</p> : null}
      {entry.unit_changed && !terminal ? <p role="status" className="text-sm text-muted-foreground">{tp("unitChanged")}</p> : null}
      {!entry.item_id && !entry.unlisted && !terminal ? <p className="text-sm text-muted-foreground">{t("itemUnavailable")}</p> : null}
      {primary ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={primary === "cancel" ? "outline" : "default"}
            disabled={change.isPending} onClick={() => choose(primary)}>
            {actionLabel(primary)}
          </Button>
          {otherActions.length ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" disabled={change.isPending}>
                  {t("moreActions")} <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {otherActions.map((action) => (
                  <DropdownMenuItem key={action} className="min-h-11"
                    onSelect={() => {
                      if (dialogActions.includes(action)) {
                        // Let the dropdown finish restoring focus before opening a second Radix layer.
                        setTimeout(() => choose(action), 0)
                      } else choose(action)
                    }}>
                    {actionLabel(action)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}
      <EntryEvents id={entry.id} onReturn={(event) => choose("return", event)} />
      {entry.item_id && entry.can_read_price ? <PriceHistory id={entry.item_id} /> : null}
      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open && !change.isPending) setDialog(null) }}>
        {dialog ? (
          <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
            <DialogHeader>
              <DialogTitle>{actionLabel(dialog)}</DialogTitle>
              <DialogDescription>
                {additionalActions.includes(dialog) ? tp(`confirm.${dialog}`, { name: entry.item_name })
                  : t(`confirm.${dialog}`, { name: entry.item_name, count: entry.pending_quantity ?? remaining, unit: entry.unit })}
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); submit(dialog, dialogVersion) }}>
              {dialog === "purchase" ? (
                <>
                  <Label className="block space-y-2">
                    <span>{t("purchasedQuantity")}</span>
                    <Input type="number" inputMode="numeric" min={1} max={remaining} step={1} required
                      className="h-11 tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
                  </Label>
                  {entry.track_batches ? (
                    <Label className="block space-y-2">
                      <span>{t("optionalExpiry")}</span>
                      <Input type="date" className="h-11 tabular-nums" value={expiry} onChange={(event) => setExpiry(event.target.value)} />
                    </Label>
                  ) : null}
                </>
              ) : null}
              {(dialog === "store" || dialog === "purchase") ? (
                <Label className="block space-y-2">
                  <span>{tp("store")}</span>
                  <Input maxLength={100} className="h-11" value={store} onChange={(event) => setStore(event.target.value)} />
                </Label>
              ) : null}
              {dialog === "purchase" && entry.can_read_price ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Label className="block space-y-2">
                      <span>{tp("totalPrice")}</span>
                      <Input type="number" inputMode="decimal" min={0} max={9999999999.99} step=".01" className="h-11"
                        value={price} onChange={(event) => setPrice(event.target.value)} />
                    </Label>
                    <Label className="block space-y-2">
                      <span>{tp("currency")}</span>
                      <Input maxLength={3} pattern="[A-Z]{3}" required={!!price} className="h-11"
                        value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} />
                    </Label>
                  </div>
                  <PurchaseReceiptPicker value={draft} onChange={(id, value, merchant, code, count) => {
                    setDraft(id)
                    if (merchant) setStore(merchant.slice(0, 100))
                    if (code && /^[A-Z]{3}$/.test(code)) setCurrency(code)
                    if (value && Number.isFinite(Number(value))) setPrice(value)
                    if (count && count <= remaining) setQuantity(String(count))
                  }} />
                </>
              ) : null}
              {dialog === "substitute" ? (
                <>
                  <Label className="block space-y-2">
                    <span>{tp("itemName")}</span>
                    <Input maxLength={200} required value={substituteName} onChange={(event) => setSubstituteName(event.target.value)} />
                  </Label>
                  <Label className="block space-y-2">
                    <span>{tp("unit")}</span>
                    <Input maxLength={32} value={substituteUnit} onChange={(event) => setSubstituteUnit(event.target.value)} />
                  </Label>
                </>
              ) : null}
              {dialog === "sync_unit" || dialog === "substitute" || (dialog === "return" && (returnEvent?.returnable_quantity ?? 0) > 0) ? (
                <Label className="block space-y-2">
                  <span>{dialog === "return" ? tp("returnQuantity") : t("requestedQuantity")}</span>
                  <Input type="number" inputMode="numeric" min={1} step={1}
                    max={dialog === "return" ? returnEvent?.returnable_quantity : 2147483647}
                    required={dialog === "sync_unit" || dialog === "substitute"} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
                </Label>
              ) : null}
              {dialog === "return" && Number(returnEvent?.refundable_amount) > 0 ? (
                <Label className="block space-y-2">
                  <span>{tp("refundAmount")} ({returnEvent?.currency})</span>
                  <Input type="number" inputMode="decimal" min="0.01" step=".01"
                    max={Number(returnEvent?.refundable_amount)} value={price} onChange={(event) => setPrice(event.target.value)} />
                </Label>
              ) : null}
              {dialog === "receive" && entry.pending_expiry_date ? (
                <p className="text-sm text-muted-foreground tabular-nums">{t("expiry")} {entry.pending_expiry_date}</p>
              ) : null}
              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setDialog(null)} disabled={change.isPending}>{t("close")}</Button>
                <Button type="submit" variant={dialog === "cancel" ? "destructive" : "default"} disabled={change.isPending || (dialog === "return" && !quantity && !price)}>
                  {change.isPending ? t("saving") : actionLabel(dialog)}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>
    </Card>
  )
}
