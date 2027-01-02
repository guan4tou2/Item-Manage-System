"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { useId, useRef, useState } from "react"

import { StockLocations } from "./stock-locations"

import { showUndoToast } from "@/components/common/undo-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { getApiErrorDetail, NetworkError, isApiError } from "@/lib/api/client"
import { adjustInventory, undoAdjustment, type InventoryAdjustment, type InventoryReason } from "@/lib/api/inventory"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useOnline } from "@/lib/offline/runtime"

type StockItem = { id: string; barcode?: string | null; name: string; quantity: number; unit?: string; pack_size?: number; target_quantity?: number | null; min_quantity?: number | null; track_batches?: boolean }
const reasons = ["use", "restock", "expired", "damaged", "waste", "correction", "correction_remove"] as const

export function InventoryActions({ item, disabled = false }: { item: StockItem; disabled?: boolean }) {
  const t = useTranslations("inventory")
  const tf = useTranslations("foodPlus")
  const tc = useTranslations("consolidate")
  const ts = useTranslations("state")
  const describe = useApiErrorMessage()
  const token = useAccessToken()
  const online = useOnline()
  const queryClient = useQueryClient()
  const id = useId()
  const [reason, setReason] = useState<InventoryReason>("use")
  const [amount, setAmount] = useState("1")
  const [measure, setMeasure] = useState<"unit" | "pack">("unit")
  const [expiryDate, setExpiryDate] = useState("")
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [retry, setRetry] = useState<InventoryAdjustment | null>(null)
  const writing = useRef<Promise<void> | null>(null)
  const invalidate = async () => {
    await Promise.all(["items", "batches", "home", "stats", "shopping", "inventory", "notifications", "locations", "categories", "tags", "tags-with-counts"].map(
      (key) => queryClient.invalidateQueries({ queryKey: [key] }),
    ))
  }
  const adjustment = useMutation({
    mutationFn: (body: InventoryAdjustment) => adjustInventory(item.id, body, token),
    onSuccess: (result) => {
      setRetry(null)
      const updated = t("actions.updated", { quantity: result.quantity })
      setMessage(updated)
      // 復原放在 toast 裡：不在按鈕列插入新按鈕，版面不會跳動
      showUndoToast(updated, { undoLabel: ts("undo"), onUndo: () => undoWhenReady(result.id) })
      return invalidate()
    },
    onError: (err, body) => {
      setRetry(err instanceof NetworkError || (isApiError(err) && err.status >= 500) ? body : null)
      const detail = getApiErrorDetail(err)
      if (detail === "quantity_reserved_by_handoff" || detail === "quantity_reserved_by_loans") setError(tc(`errors.${detail}`))
      else setError(detail === "insufficient_quantity" ? t("actions.insufficient") : describe(err, t("actions.failed")))
    },
  })
  const undo = useMutation({
    mutationFn: (movementId: string) => undoAdjustment(item.id, movementId, token),
    onSuccess: (result) => {
      setMessage(t("actions.undone", { quantity: result.quantity }))
      return invalidate()
    },
    onError: (err) => setError(describe(err, t("actions.undoFailed"))),
  })

  async function run(body: InventoryAdjustment | string) {
    if (writing.current || disabled || !online || !token) return
    let finished = () => {}
    writing.current = new Promise((resolve) => { finished = resolve })
    setError("")
    setMessage("")
    try {
      if (typeof body === "string") await undo.mutateAsync(body)
      else await adjustment.mutateAsync(body)
    } catch {
      // The mutation renders the outcome beside the controls.
    } finally {
      writing.current = null
      finished()
    }
  }

  /** 剛記錄完、畫面還在重新讀取時就按復原：等它結束再送，不能默默忽略（提示已經關掉，沒有第二次機會）。 */
  async function undoWhenReady(movementId: string) {
    while (writing.current) await writing.current
    await run(movementId)
  }

  const busy = adjustment.isPending || undo.isPending
  const locked = disabled || !online || !token || busy
  const unavailable = locked || retry !== null
  const isRestock = reason === "restock"
  const restockTarget = item.target_quantity
  const positions = item.barcode ? <StockLocations itemId={item.id} quantity={item.quantity} disabled={locked} refresh={invalidate} /> : null
  if (disabled) return positions
  const empty = item.quantity === 0
  const field = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm"
  return (
    <>
      <section aria-labelledby={`${id}-title`} className="space-y-3">
        <h2 id={`${id}-title`} className="sr-only">{t("actions.title")}</h2>
        {item.min_quantity != null && item.quantity < item.min_quantity && (
          <p className="text-sm text-warning">{t("actions.lowStock", { minimum: item.min_quantity })}</p>
        )}
        {/* 同一列只有一個主要按鈕：有庫存時是「取用」，用完了換成「補貨」 */}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={empty ? "outline" : "default"} className="flex-1 sm:flex-none sm:min-w-28" disabled={unavailable || empty}
            onClick={() => void run({ request_id: crypto.randomUUID(), reason: "use" })}>
            {t("actions.useOne")}
          </Button>
          <Button type="button" variant={empty ? "default" : "outline"} className="flex-1 sm:flex-none sm:min-w-28" disabled={unavailable}
            onClick={() => void run({ request_id: crypto.randomUUID(), reason: "restock" })}>
            {t("actions.addOne")}
          </Button>
          {/* 最後一點用掉：一下就歸零，不必打開調整表單再輸入剩餘數量（RO-15） */}
          {item.quantity > 1 && (
            <Button type="button" variant="outline" disabled={unavailable}
              onClick={() => void run({ request_id: crypto.randomUUID(), reason: "use", amount: item.quantity, measure: "unit" })}>
              {t("actions.useAll")}
            </Button>
          )}
          {restockTarget != null && item.quantity < restockTarget && (
            <Button type="button" variant="outline" disabled={unavailable}
              onClick={() => void run({ request_id: crypto.randomUUID(), reason: "fill" })}>
              {t("actions.fill", { target: restockTarget })}
            </Button>
          )}
        </div>
        {!online && <p className="text-sm text-muted-foreground">{t("actions.offline")}</p>}
        {/* 固定留一行：結果出現時下面的內容不會被推開 */}
        <p role="status" className="min-h-5 text-sm tabular-nums text-muted-foreground">{busy ? t("loading") : message}</p>
        {error && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p role="alert" className="text-sm text-destructive">{error}</p>
            {retry && <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => void run(retry)}>{t("retry")}</Button>}
          </div>
        )}
        <details className="group border-t">
          <summary className="cursor-pointer py-3 text-sm font-medium">{t("actions.custom")}</summary>
          <form method="post" className="grid gap-3 pb-2 sm:grid-cols-2" onSubmit={(event) => {
            event.preventDefault()
            if (unavailable) return
            void run({
              request_id: crypto.randomUUID(), reason, amount: Number(amount), measure,
              ...(isRestock && item.track_batches && expiryDate && { expiry_date: expiryDate }),
            })
          }}>
            <div className="space-y-2">
              <Label htmlFor={`${id}-reason`}>{t("actions.reason")}</Label>
              <select id={`${id}-reason`} disabled={unavailable} value={reason}
                onChange={(event) => setReason(event.target.value as InventoryReason)}
                className={field}>
                {reasons.map((option) => <option key={option} value={option}>{option === "waste" ? tf("wasteReasons.waste") : t(`reasons.${option}`)}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-amount`}>{t("actions.amount")}</Label>
              <div className="flex gap-2">
                <Input className="min-w-16 tabular-nums" id={`${id}-amount`} type="number" inputMode="numeric" min={1} max={2147483647} required
                  disabled={unavailable} value={amount} onChange={(event) => setAmount(event.target.value)} />
                <select aria-label={t("settings.unit")} value={measure}
                  onChange={(event) => setMeasure(event.target.value as "unit" | "pack")} disabled={unavailable}
                  className={field}>
                  <option value="unit">{item.unit || t("actions.baseUnit")}</option>
                  <option value="pack">{t("actions.pack", { size: item.pack_size ?? 1 })}</option>
                </select>
              </div>
            </div>
            {isRestock && item.track_batches && (
              <div className="space-y-2">
                <Label htmlFor={`${id}-expiry`}>{t("actions.expiry")}</Label>
                <Input id={`${id}-expiry`} type="date" value={expiryDate} disabled={unavailable}
                  onChange={(event) => setExpiryDate(event.target.value)} />
              </div>
            )}
            <Button type="submit" variant="outline" disabled={unavailable} className="justify-self-start sm:col-span-2">
              {t("actions.submit")}
            </Button>
          </form>
        </details>
      </section>
      {positions}
    </>
  )
}
