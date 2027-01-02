"use client"

import Link from "next/link"
import { MoreHorizontal } from "lucide-react"
import { useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useFormatter, useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { showUndoToast } from "@/components/common/undo-toast"
import { BlockError, BlockLoading } from "@/components/common/block-state"
import { ApiError, getApiErrorDetail } from "@/lib/api/client"
import { changeShopping, shoppingEvents } from "@/lib/api/shopping"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { formatDate, formatDateTime } from "@/lib/format/date"
import { listDrafts } from "@/lib/api/ai-drafts"
import { useAccessToken } from "@/lib/auth/use-auth"
import type { ShoppingAction, ShoppingChange, ShoppingEntry, ShoppingEvent } from "@/lib/api/shopping"
import { useChangeShopping, useShoppingEvents, useShoppingPrices } from "@/lib/hooks/use-shopping"
import { cn } from "@/lib/utils"

type DialogAction = "purchase" | "cancel" | "store" | "substitute" | "return" | "sync_unit"
const dialogActions: ShoppingAction[] = ["purchase", "cancel", "store", "substitute", "return", "sync_unit"]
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
    <details onToggle={(event) => setEnabled(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">{t("linkReceipt")}</summary>
      <Label className="block">
        <span className="sr-only">{t("linkReceipt")}</span>
        <select className="min-h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:text-sm" value={value}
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
  const locale = useLocale()
  const prices = useShoppingPrices(id, true)
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">{t("priceHistory")}</h3>
      {prices.isPending ? <BlockLoading rows={1} /> : null}
      {prices.isError ? <BlockError message={t("priceLoadError")} onRetry={() => void prices.refetch()} /> : null}
      {prices.data?.length === 0 ? <p className="text-sm text-muted-foreground">{t("noPrices")}</p> : null}
      {prices.data?.length ? (
        <ul className="divide-y">
          {prices.data.map((price, index) => (
            <li key={`${price.bought_at}-${index}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm tabular-nums">
              <span>{price.store ?? t("unknownStore")} · {formatDate(price.bought_at, locale, "Asia/Taipei")}</span>
              <span>{f.number(Number(price.amount) / price.quantity, { style: "currency", currency: price.currency })}{price.unit ? ` / ${price.unit}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function EntryEvents({ id, onReturn }: { id: string; onReturn: (event: ShoppingEvent) => void }) {
  const t = useTranslations("shopping")
  const f = useFormatter()
  const locale = useLocale()
  const tp = useTranslations("shoppingPlus")
  const events = useShoppingEvents(id, true)

  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">{t("events")}</h3>
      {events.isPending ? <BlockLoading rows={2} /> : null}
      {events.isError ? <BlockError error={events.error} onRetry={() => void events.refetch()} /> : null}
      {events.data ? (
        <ol className="divide-y">
          {events.data.map((event) => (
            <li key={event.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-0">{event.actor_name} · {additionalActions.includes(event.action as ShoppingAction) ? tp(`event.${event.action}`) : t(`event.${event.action}`)}
                {event.quantity != null ? <span className="tabular-nums"> · {event.quantity}</span> : null}
                {event.store ? ` · ${event.store}` : ""}
                {event.amount != null && event.currency ? ` · ${f.number(Number(event.amount), { style: "currency", currency: event.currency })}` : ""}
                {event.note ? ` · ${event.note}` : ""}
                {event.receipt_id ? (
                  <Link className="ml-2 text-primary hover:underline" href={`/items/drafts/receipts/${event.receipt_id}`}>{tp("receipt")}</Link>
                ) : null}
                {event.expiry_date ? <span className="tabular-nums"> · {formatDate(event.expiry_date, locale)}</span> : null}
              </span>
              <time className="text-xs text-muted-foreground tabular-nums" dateTime={event.created_at}>
                {formatDateTime(event.created_at, locale, "Asia/Taipei")}
              </time>
              {(event.returnable_quantity ?? 0) > 0 || Number(event.refundable_amount) > 0 ? (
                <Button type="button" variant="outline" size="sm" className="basis-full sm:basis-auto" onClick={() => onReturn(event)}>
                  {tp("action.return")}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  )
}

/**
 * 一列的欄位配置：手機是「名稱／數量＋狀態」兩行加右側操作；
 * 1024px 以上排成四欄，和 `ShoppingClient` 的表頭對齊。
 */
export const shoppingRowGrid = cn(
  "grid items-center gap-x-3 gap-y-0.5 grid-cols-[auto_minmax(0,1fr)_auto]",
  "[grid-template-areas:'name_name_act'_'qty_meta_act']",
  "lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_6.5rem_13rem] lg:gap-x-4 lg:[grid-template-areas:'name_meta_qty_act']",
)

const REFRESH_AFTER_STOCK = ["shopping", "home", "items", "stats", "batches", "item-history", "inventory", "settlement", "notifications"]

type Notice = { kind: "conflict"; action: ShoppingAction } | { kind: "error"; message: string }

export function ShoppingEntryRow({ entry, focused, showScope }: {
  entry: ShoppingEntry
  focused: boolean
  /** 同時列出多個清單範圍時才顯示範圍名稱。 */
  showScope: boolean
}) {
  const t = useTranslations("shopping")
  const tp = useTranslations("shoppingPlus")
  const ts = useTranslations("state")
  const f = useFormatter()
  const locale = useLocale()
  const explain = useApiErrorMessage()
  const token = useAccessToken()
  const qc = useQueryClient()
  const change = useChangeShopping(entry.id)
  const [dialog, setDialog] = useState<DialogAction | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [quantity, setQuantity] = useState("")
  const [expiry, setExpiry] = useState("")
  const [price, setPrice] = useState("")
  const [currency, setCurrency] = useState("TWD")
  const [store, setStore] = useState("")
  const [substituteName, setSubstituteName] = useState("")
  const [substituteUnit, setSubstituteUnit] = useState("")
  const [draft, setDraft] = useState("")
  const [returnEvent, setReturnEvent] = useState<ShoppingEvent | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [dialogConflict, setDialogConflict] = useState(false)
  const lastRequest = useRef<ShoppingChange | null>(null)
  const undoToast = useRef<string | number | null>(null)

  const name = entry.item_name
  const remaining = entry.requested_quantity - entry.received_quantity
  const stagedPartial = entry.status === "purchased" && (entry.pending_quantity ?? 0) < remaining
  const terminal = entry.status === "received" || entry.status === "cancelled"
  const actions = entry.available_actions
  const primary = (["receive", "purchase", "resume", "sync_unit"] as const).find((action) => actions.includes(action))
  // 追蹤批次的庫存物品要填效期；還沒建檔的商品不強迫填
  const needsExpiry = entry.track_batches && !entry.unlisted
  const menuActions = actions.filter((action) => action !== primary)
  const amountText = (count: number) => t("amount", { count, unit: entry.unit }).trim()
  const actionLabel = (action: ShoppingAction) =>
    additionalActions.includes(action) ? tp(`action.${action}`) : t(`action.${action}`)
  const statusLabel = entry.out_of_stock && !terminal
    ? tp("outOfStock")
    : t(stagedPartial ? "status.purchasedPartial" : `status.${entry.status}`)

  function describe(error: unknown, action: ShoppingAction) {
    const detail = getApiErrorDetail(error)
    if (detail === "shopping_receipt_unavailable") return tp("receiptUnavailable")
    if (action === "return" && ["shopping_return_stock_changed", "quantity_reserved_by_loans", "insufficient_quantity"].includes(detail ?? "")) {
      return tp("returnUnavailable")
    }
    if (detail === "shopping_batch_mode_changed") return t("batchModeChanged")
    if (error instanceof ApiError && error.status === 409) return t("entryChanged")
    return explain(error, t("actionError"))
  }

  function run(
    action: ShoppingAction,
    fields: Partial<ShoppingChange>,
    options: { inDialog?: boolean; onDone?: (updated: ShoppingEntry) => void } = {},
  ) {
    if (change.isPending) return
    // 這一項有新的動作時，上一個「復原」已經對不上版本，先收掉
    if (undoToast.current !== null) toast.dismiss(undoToast.current)
    undoToast.current = null
    setNotice(null)
    setDialogError(null)
    const body = { unit: "", ...fields, action, version: entry.version }
    const last = lastRequest.current
    // 內容完全相同的重送沿用同一個 request_id，伺服器只會執行一次
    const same = last !== null && (Object.keys(body) as (keyof typeof body)[]).length === Object.keys(last).length - 1
      && (Object.keys(body) as (keyof typeof body)[]).every((key) => last[key] === body[key])
    const command: ShoppingChange = { ...body, request_id: same ? last.request_id : crypto.randomUUID() }
    lastRequest.current = command
    change.mutate(command, {
      onSuccess: (updated) => {
        setDialog(null)
        setDialogConflict(false)
        options.onDone?.(updated)
      },
      onError: (error) => {
        const conflict = error instanceof ApiError && error.status === 409
          && getApiErrorDetail(error) === "shopping_entry_changed"
        if (options.inDialog) {
          // 留著對話框與已填的內容：清單重新載入後，用最新版本再送一次即可
          if (conflict) setDialogConflict(true)
          else setDialogError(describe(error, action))
        } else {
          setNotice(conflict ? { kind: "conflict", action } : { kind: "error", message: describe(error, action) })
        }
      },
    })
  }

  function refresh() {
    for (const key of REFRESH_AFTER_STOCK) void qc.invalidateQueries({ queryKey: [key] })
  }

  async function undoPurchase(updated: ShoppingEntry) {
    try {
      const reopened = await changeShopping(updated.id, {
        action: "undo_purchase", version: updated.version, unit: "", request_id: crypto.randomUUID(),
      }, token)
      // 「已買」會順便認領；原本沒人認領的，復原時一併放掉
      if (!entry.assignee_name && reopened.available_actions.includes("release")) {
        await changeShopping(updated.id, {
          action: "release", version: reopened.version, unit: "", request_id: crypto.randomUUID(),
        }, token)
      }
      toast(t("purchaseUndone", { name }))
    } catch {
      toast.error(t("undoFailed"))
    } finally {
      refresh()
    }
  }

  async function undoReceive(updated: ShoppingEntry) {
    try {
      const events = await shoppingEvents(updated.id, token)
      const received = events
        .filter((event) => event.action === "receive" && (event.returnable_quantity ?? 0) > 0)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
      if (!received) throw new Error("nothing to return")
      await changeShopping(updated.id, {
        action: "return", version: updated.version, unit: "", quantity: received.returnable_quantity ?? undefined,
        related_event_id: received.id, request_id: crypto.randomUUID(),
      }, token)
      toast(t("receiveUndone", { name }))
    } catch {
      toast.error(t("undoFailed"))
    } finally {
      refresh()
    }
  }

  function openDialog(action: DialogAction, event?: ShoppingEvent) {
    setQuantity(action === "return" || action === "substitute" ? "" : String(remaining))
    setExpiry("")
    setPrice("")
    setStore(entry.store ?? "")
    setDraft("")
    setSubstituteName("")
    setSubstituteUnit(entry.unit)
    setReturnEvent(event ?? null)
    setDialogError(null)
    setDialogConflict(false)
    setDialog(action)
  }

  function choose(action: ShoppingAction) {
    if (dialogActions.includes(action)) openDialog(action as DialogAction)
    else run(action, {})
  }

  function buy() {
    // 追蹤批次的物品要填效期，直接開明細；其他一按就記為買齊
    if (needsExpiry) return openDialog("purchase")
    run("purchase", { quantity: remaining, store: entry.store ?? "" }, {
      onDone: (updated) => {
        undoToast.current = showUndoToast(t("bought", { name }), {
          undoLabel: ts("undo"), onUndo: () => undoPurchase(updated),
        })
      },
    })
  }

  function receive() {
    const count = entry.pending_quantity ?? remaining
    run("receive", {}, {
      onDone: (updated) => {
        undoToast.current = showUndoToast(t("receivedNamed", { name, amount: amountText(count) }), {
          undoLabel: ts("undo"), onUndo: () => undoReceive(updated),
        })
      },
    })
  }

  function submitDialog(action: DialogAction) {
    const physical = ["purchase", "return", "sync_unit", "substitute"].includes(action)
    const amount = (action === "purchase" || action === "return") && price ? price : undefined
    run(action, {
      quantity: physical && quantity ? Number(quantity) : undefined,
      expiry_date: action === "purchase" && expiry ? expiry : undefined,
      amount,
      currency: amount && action === "purchase" ? currency : undefined,
      store: ["purchase", "store"].includes(action) ? store : undefined,
      item_name: action === "substitute" ? substituteName.trim() : undefined,
      unit: action === "substitute" ? substituteUnit.trim() : "",
      related_event_id: action === "return" ? returnEvent?.id : undefined,
      receipt_draft_id: action === "purchase" && draft ? draft : undefined,
    }, {
      inDialog: true,
      onDone: (updated) => {
        if (action === "purchase") {
          undoToast.current = showUndoToast(t("bought", { name }), { undoLabel: ts("undo"), onUndo: () => undoPurchase(updated) })
        } else toast.success(t("updated"))
      },
    })
  }

  const meta = [
    showScope ? entry.scope_name ?? t("personal") : null,
    entry.store,
    entry.unlisted ? tp("unlisted") : null,
    entry.assignee_name && !terminal && entry.status !== "purchased" ? t("assignee", { name: entry.assignee_name }) : null,
    entry.status === "purchased" && entry.pending_quantity != null
      ? [
          stagedPartial ? t("status.purchasedPartial") : t("status.purchased"),
          entry.pending_expiry_date ? `${t("expiry")} ${formatDate(entry.pending_expiry_date, locale)}` : null,
          entry.pending_price != null && entry.pending_currency
            ? f.number(Number(entry.pending_price), { style: "currency", currency: entry.pending_currency }) : null,
        ].filter(Boolean).join(" · ")
      : null,
    entry.out_of_stock && !terminal ? tp("outOfStock") : null,
    !entry.out_of_stock && ["shopping", "deferred", "received", "cancelled"].includes(entry.status) ? t(`status.${entry.status}`) : null,
    entry.received_quantity > 0 && (entry.status !== "received" || entry.received_quantity !== entry.requested_quantity)
      ? t("progress", { received: entry.received_quantity, requested: entry.requested_quantity, unit: entry.unit }).trim() : null,
  ].filter(Boolean)
  const shownQuantity = entry.status === "purchased" ? entry.pending_quantity ?? remaining
    : entry.status === "received" ? entry.received_quantity
      : entry.status === "cancelled" ? entry.requested_quantity : remaining

  const noticeText = notice === null ? null
    : notice.kind === "error" ? notice.message
      : notice.action === "claim" && entry.assignee_name ? t("conflictClaimed", { name: entry.assignee_name })
        : t("conflictChanged")
  const dialogBlocked = dialog !== null && dialogConflict && dialog !== "return" && !actions.includes(dialog)

  return (
    <div className={cn(shoppingRowGrid, "px-3 py-2 lg:px-4", focused && "bg-accent/60")} data-testid="shopping-entry" data-status={entry.status}>
      <p className="min-w-0 break-words text-sm font-medium [grid-area:name]">
        {entry.item_id ? <Link className="hover:underline" href={`/items/${entry.item_id}` as never}>{name}</Link> : name}
      </p>
      <p className="text-sm font-medium tabular-nums [grid-area:qty] lg:text-right lg:font-normal">{amountText(shownQuantity)}</p>
      <div className="min-w-0 text-sm text-muted-foreground [grid-area:meta]">
        {meta.length ? <p className="break-words">{meta.join(" · ")}</p> : null}
        {entry.unit_changed && !terminal ? <p role="status" className="text-warning">{tp("unitChanged")}</p> : null}
        {!entry.item_id && !entry.unlisted && !terminal ? <p>{t("itemUnavailable")}</p> : null}
      </div>
      <div className="flex items-center justify-end gap-1 [grid-area:act]">
        {primary === "receive" ? (
          <Button type="button" disabled={change.isPending} aria-label={t("action.receiveFor", { name })} onClick={receive}>
            {t("action.receiveShort")}
          </Button>
        ) : primary === "purchase" ? (
          <Button type="button" variant="outline" disabled={change.isPending} aria-label={t("action.boughtFor", { name })} onClick={buy}>
            {t(needsExpiry ? "action.boughtDetails" : "action.bought")}
          </Button>
        ) : primary ? (
          <Button type="button" variant="outline" disabled={change.isPending} onClick={() => choose(primary)}>
            {actionLabel(primary)}
          </Button>
        ) : null}
        {menuActions.length || primary === "purchase" ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" disabled={change.isPending} aria-label={t("moreFor", { name })}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {primary === "purchase" && !needsExpiry ? (
                // 先讓選單把焦點還回去，再開第二層
                <DropdownMenuItem className="min-h-11" onSelect={() => setTimeout(() => openDialog("purchase"), 0)}>
                  {t("action.purchaseDetails")}
                </DropdownMenuItem>
              ) : null}
              {menuActions.map((action) => (
                <DropdownMenuItem key={action} className="min-h-11"
                  onSelect={() => {
                    if (dialogActions.includes(action)) setTimeout(() => choose(action), 0)
                    else choose(action)
                  }}>
                  {actionLabel(action)}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem className="min-h-11" onSelect={() => setTimeout(() => setDetailsOpen(true), 0)}>
                {t("events")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button type="button" variant="ghost" size="sm" aria-label={t("eventsFor", { name })} onClick={() => setDetailsOpen(true)}>
            {t("events")}
          </Button>
        )}
      </div>
      {noticeText ? (
        <p role="alert" data-testid="shopping-entry-notice"
          className={cn("col-span-full text-sm", notice?.kind === "error" ? "text-destructive" : "text-foreground")}>
          {noticeText}
        </p>
      ) : null}

      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        {detailsOpen ? (
          <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
            <DialogHeader>
              <DialogTitle>{name}</DialogTitle>
              <DialogDescription>{[amountText(entry.requested_quantity), statusLabel].join(" · ")}</DialogDescription>
            </DialogHeader>
            <EntryEvents id={entry.id} onReturn={(event) => {
              setDetailsOpen(false)
              setTimeout(() => openDialog("return", event), 0)
            }} />
            {entry.item_id && entry.can_read_price ? <PriceHistory id={entry.item_id} /> : null}
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open && !change.isPending) setDialog(null) }}>
        {dialog ? (
          <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
            <DialogHeader>
              <DialogTitle>{actionLabel(dialog)}</DialogTitle>
              <DialogDescription>
                {additionalActions.includes(dialog) ? tp(`confirm.${dialog}`, { name })
                  : t(`confirm.${dialog as "purchase" | "cancel"}`, { name, amount: amountText(remaining) })}
              </DialogDescription>
            </DialogHeader>
            <form method="post" className="space-y-4" onSubmit={(event) => { event.preventDefault(); submitDialog(dialog) }}>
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
                      <Input type="number" inputMode="decimal" min={0} max={9999999999.99} step=".01" className="h-11 tabular-nums"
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
                    <Input maxLength={200} required className="h-11" value={substituteName} onChange={(event) => setSubstituteName(event.target.value)} />
                  </Label>
                  <Label className="block space-y-2">
                    <span>{tp("unit")}</span>
                    <Input maxLength={32} className="h-11" value={substituteUnit} onChange={(event) => setSubstituteUnit(event.target.value)} />
                  </Label>
                </>
              ) : null}
              {dialog === "sync_unit" || dialog === "substitute" || (dialog === "return" && (returnEvent?.returnable_quantity ?? 0) > 0) ? (
                <Label className="block space-y-2">
                  <span>{dialog === "return" ? tp("returnQuantity") : t("requestedQuantity")}</span>
                  <Input type="number" inputMode="numeric" min={1} step={1} className="h-11 tabular-nums"
                    max={dialog === "return" ? returnEvent?.returnable_quantity ?? undefined : 2147483647}
                    required={dialog === "sync_unit" || dialog === "substitute"} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
                </Label>
              ) : null}
              {dialog === "return" && Number(returnEvent?.refundable_amount) > 0 ? (
                <Label className="block space-y-2">
                  <span>{tp("refundAmount")} ({returnEvent?.currency})</span>
                  <Input type="number" inputMode="decimal" min="0.01" step=".01" className="h-11 tabular-nums"
                    max={Number(returnEvent?.refundable_amount)} value={price} onChange={(event) => setPrice(event.target.value)} />
                </Label>
              ) : null}
              {dialogConflict ? (
                <p role="alert" data-testid="shopping-dialog-conflict" className="text-sm">
                  {dialogBlocked ? t("conflictUnavailable", { status: statusLabel }) : t("conflictDialog", { status: statusLabel })}
                </p>
              ) : null}
              {dialogError ? <p role="alert" className="text-sm text-destructive">{dialogError}</p> : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialog(null)} disabled={change.isPending}>{t("close")}</Button>
                <Button type="submit" variant={dialog === "cancel" ? "destructive" : "default"}
                  disabled={change.isPending || dialogBlocked || (dialog === "return" && !quantity && !price)}>
                  {change.isPending ? t("saving") : actionLabel(dialog)}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  )
}
