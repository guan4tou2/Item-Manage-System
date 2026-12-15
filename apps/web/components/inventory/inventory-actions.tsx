"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Minus, Plus, Undo2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { useId, useRef, useState } from "react"

import { StockLocations } from "./stock-locations"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { getApiErrorDetail, NetworkError, isApiError } from "@/lib/api/client"
import { adjustInventory, undoAdjustment, type InventoryAdjustment, type InventoryReason } from "@/lib/api/inventory"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useOnline } from "@/lib/offline/runtime"

type StockItem = { id: string; barcode?: string | null; name: string; quantity: number; unit?: string; pack_size?: number; target_quantity?: number | null; min_quantity?: number | null; track_batches?: boolean }
const reasons = ["use", "restock", "expired", "damaged", "waste", "correction", "correction_remove"] as const

export function InventoryActions({ item, disabled = false }: { item: StockItem; disabled?: boolean }) {
  const t = useTranslations("inventory")
  const tf = useTranslations("foodPlus")
  const tc = useTranslations("consolidate")
  const token = useAccessToken()
  const online = useOnline()
  const queryClient = useQueryClient()
  const id = useId()
  const [reason, setReason] = useState<InventoryReason>("use")
  const [amount, setAmount] = useState("1")
  const [measure, setMeasure] = useState<"unit" | "pack">("unit")
  const [expiryDate, setExpiryDate] = useState("")
  const [latest, setLatest] = useState<string | null>(null)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [retry, setRetry] = useState<InventoryAdjustment | null>(null)
  const writing = useRef(false)
  const invalidate = async () => {
    await Promise.all(["items", "batches", "home", "stats", "shopping", "inventory", "notifications", "locations", "categories", "tags", "tags-with-counts"].map(
      (key) => queryClient.invalidateQueries({ queryKey: [key] }),
    ))
  }
  const adjustment = useMutation({
    mutationFn: (body: InventoryAdjustment) => adjustInventory(item.id, body, token),
    onSuccess: (result) => {
      setRetry(null)
      setLatest(result.id)
      setMessage(t("actions.updated", { quantity: result.quantity }))
      return invalidate()
    },
    onError: (err, body) => {
      setRetry(err instanceof NetworkError || (isApiError(err) && err.status >= 500) ? body : null)
      const detail = getApiErrorDetail(err)
      if (detail === "quantity_reserved_by_handoff" || detail === "quantity_reserved_by_loans") setError(tc(`errors.${detail}`))
      else setError(detail === "insufficient_quantity" ? t("actions.insufficient") : t("actions.failed"))
    },
  })
  const undo = useMutation({
    mutationFn: (movementId: string) => undoAdjustment(item.id, movementId, token),
    onSuccess: (result) => {
      setLatest(null)
      setMessage(t("actions.undone", { quantity: result.quantity }))
      return invalidate()
    },
    onError: () => setError(t("actions.undoFailed")),
  })

  async function run(body: InventoryAdjustment | string) {
    if (writing.current || disabled || !online || !token) return
    writing.current = true
    setError("")
    setMessage("")
    try {
      if (typeof body === "string") await undo.mutateAsync(body)
      else await adjustment.mutateAsync(body)
    } catch {
      // The mutation renders the outcome beside the controls.
    } finally {
      writing.current = false
    }
  }

  const busy = adjustment.isPending || undo.isPending
  const locked = disabled || !online || !token || busy
  const unavailable = locked || retry !== null
  const isRestock = reason === "restock"
  const restockTarget = item.target_quantity
  const positions = item.barcode ? <StockLocations itemId={item.id} quantity={item.quantity} disabled={locked} refresh={invalidate} /> : null
  if (disabled) return positions
  return (
    <>
      <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-lg border p-4">
        <h2 id={`${id}-title`} className="text-sm font-semibold">{t("actions.title")}</h2>
        {item.min_quantity != null && item.quantity < item.min_quantity && (
          <p className="text-sm text-warning">{t("actions.lowStock", { minimum: item.min_quantity })}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={unavailable || item.quantity === 0}
            onClick={() => void run({ request_id: crypto.randomUUID(), reason: "use" })}>
            <Minus aria-hidden="true" />{t("actions.useOne")}
          </Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={unavailable}
            onClick={() => void run({ request_id: crypto.randomUUID(), reason: "restock" })}>
            <Plus aria-hidden="true" />{t("actions.addOne")}
          </Button>
          {restockTarget != null && item.quantity < restockTarget && (
            <Button type="button" variant="outline" className="min-h-11" disabled={unavailable}
              onClick={() => void run({ request_id: crypto.randomUUID(), reason: "fill" })}>
              {t("actions.fill", { target: restockTarget })}
            </Button>
          )}
          {latest && (
            <Button type="button" variant="ghost" className="min-h-11" disabled={unavailable} onClick={() => void run(latest)}>
              <Undo2 aria-hidden="true" />{t("actions.undo")}
            </Button>
          )}
        </div>
        <details className="border-t pt-2">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{t("actions.custom")}</summary>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
            event.preventDefault()
            if (unavailable) return
            void run({
              request_id: crypto.randomUUID(), reason, amount: Number(amount), measure,
              ...(isRestock && item.track_batches && expiryDate && { expiry_date: expiryDate }),
            })
          }}>
            <div className="space-y-1">
              <Label htmlFor={`${id}-reason`}>{t("actions.reason")}</Label>
              <select id={`${id}-reason`} disabled={unavailable} value={reason}
                onChange={(event) => setReason(event.target.value as InventoryReason)}
                className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm">
                {reasons.map((option) => <option key={option} value={option}>{option === "waste" ? tf("wasteReasons.waste") : t(`reasons.${option}`)}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-amount`}>{t("actions.amount")}</Label>
              <div className="flex gap-2">
                <Input className="min-h-11 min-w-16" id={`${id}-amount`} type="number" min={1} max={2147483647} required
                  disabled={unavailable} value={amount} onChange={(event) => setAmount(event.target.value)} />
                <select aria-label={t("settings.unit")} value={measure}
                  onChange={(event) => setMeasure(event.target.value as "unit" | "pack")} disabled={unavailable}
                  className="min-h-11 w-full rounded-md border border-input bg-background px-2 text-sm">
                  <option value="unit">{item.unit || t("actions.baseUnit")}</option>
                  <option value="pack">{t("actions.pack", { size: item.pack_size ?? 1 })}</option>
                </select>
              </div>
            </div>
            {isRestock && item.track_batches && (
              <div className="space-y-1">
                <Label htmlFor={`${id}-expiry`}>{t("actions.expiry")}</Label>
                <Input id={`${id}-expiry`} type="date" value={expiryDate} disabled={unavailable}
                  onChange={(event) => setExpiryDate(event.target.value)} className="min-h-11" />
              </div>
            )}
            <Button type="submit" variant="outline" disabled={unavailable} className="min-h-11 justify-self-start sm:col-span-2">
              {t("actions.submit")}
            </Button>
          </form>
        </details>
        {!online && <p className="text-sm text-muted-foreground">{t("actions.offline")}</p>}
        {(busy || message) && <p role="status" className="text-sm tabular-nums text-muted-foreground">{busy ? t("loading") : message}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {retry && <Button type="button" variant="outline" className="min-h-11" disabled={locked} onClick={() => void run(retry)}>{t("retry")}</Button>}
      </section>
      {positions}
    </>
  )
}
