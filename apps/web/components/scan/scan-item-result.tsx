"use client"

import Link from "next/link"
import { useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"

import { BlockError } from "@/components/common/block-state"
import { EditableOnly } from "@/components/common/editable-only"
import { showUndoToast } from "@/components/common/undo-toast"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import type { BarcodeLocalMatch } from "@/lib/api/barcodes"
import { isApiError } from "@/lib/api/client"
import { adjustInventory, undoAdjustment } from "@/lib/api/inventory"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { invalidateItemWorkflowSurfaces, useItem } from "@/lib/hooks/use-items"

type Reason = "use" | "restock"

interface Props {
  id: string
  /** 條碼內查已經拿到的資料；物品本體載入前先顯示。 */
  match?: BarcodeLocalMatch
  /** 取用或補貨完成後呼叫（掃描器據此繼續掃下一件）。 */
  onRecorded?: () => void
}

/**
 * 掃到家裡已有的物品：名稱、位置、現有數量，以及就地取用／補貨。
 * 掃描 → 按一下「取用」就完成，不必先進物品頁（DESIGN.md §7.6 快速記錄）。
 */
export function ScanItemResult({ id, match, onRecorded }: Props) {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const token = useAccessToken()
  const qc = useQueryClient()
  const query = useItem(id)
  const item = query.data
  const [amount, setAmount] = useState("1")
  const [pack, setPack] = useState(false)
  const [message, setMessage] = useState("")
  const request = useRef({ signature: "", id: "" })

  const entered = Number(amount)
  const packSize = item?.pack_size ?? 1
  const byPack = pack && packSize > 1
  const count = byPack ? entered * packSize : entered
  const amountValid = /^\d+$/.test(amount) && entered >= 1 && count <= 2_147_483_647
  const name = item?.name ?? match?.name
  const unit = item?.unit ?? ""
  const quantity = item?.quantity ?? match?.quantity
  const location = item ? item.location?.path : match?.location_path

  const adjust = useMutation({
    mutationFn: (reason: Reason) => {
      const signature = `${id}:${reason}:${entered}:${byPack}`
      if (request.current.signature !== signature) {
        request.current = { signature, id: crypto.randomUUID() }
      }
      return adjustInventory(
        id,
        { request_id: request.current.id, reason, amount: entered, measure: byPack ? "pack" : "unit" },
        token,
      )
    },
    onSuccess: (movement, reason) => {
      request.current = { signature: "", id: "" }
      invalidateItemWorkflowSurfaces(qc)
      const text = t(reason === "use" ? "scan.item.took" : "scan.item.restocked", {
        count,
        quantity: movement.quantity,
        unit,
      })
      setMessage(text)
      showUndoToast(text, {
        undoLabel: t("state.undo"),
        onUndo: async () => {
          try {
            const undone = await undoAdjustment(id, movement.id, token)
            invalidateItemWorkflowSurfaces(qc)
            setMessage(t("scan.item.undone", { quantity: undone.quantity, unit }))
          } catch (error) {
            setMessage(describe(error, t("scan.item.failed")))
          }
        },
      })
      onRecorded?.()
    },
  })

  if (!name) {
    if (query.isError) {
      const missing = isApiError(query.error) && query.error.status === 404
      return (
        <BlockError
          message={missing ? t("scan.item.missing") : undefined}
          error={query.error}
          onRetry={missing ? undefined : () => void query.refetch()}
          retrying={query.isFetching}
        />
      )
    }
    return (
      <div role="status" className="space-y-2">
        <span className="sr-only">{t("state.loading")}</span>
        <Skeleton aria-hidden className="h-6 w-2/3" />
        <Skeleton aria-hidden className="h-11 w-full" />
      </div>
    )
  }

  return (
    <div data-testid="scan-item-result" className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold [overflow-wrap:anywhere]">{name}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {location ?? t("scan.candidates.noLocation")}
          </p>
        </div>
        {quantity !== undefined ? (
          <p className="shrink-0 text-right text-2xl font-bold tabular-nums">
            {quantity}
            {unit ? <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span> : null}
          </p>
        ) : null}
      </div>

      <EditableOnly>
        <form method="post"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => event.preventDefault()}
        >
          <div className="space-y-1">
            <Label htmlFor="scan-item-amount">{t("scan.item.amount")}</Label>
            <Input
              id="scan-item-amount"
              className="w-20 tabular-nums"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              aria-invalid={!amountValid}
              aria-describedby={!amountValid ? "scan-item-amount-error" : undefined}
            />
          </div>
          {packSize > 1 ? (
            <div className="flex min-h-11 items-center gap-3">
              <Checkbox id="scan-item-pack" checked={pack} onCheckedChange={(checked) => setPack(checked === true)} />
              <Label htmlFor="scan-item-pack" className="font-normal">{t("scan.item.byPack", { size: packSize })}</Label>
            </div>
          ) : null}
          <Button
            type="button"
            className="flex-1 sm:flex-none sm:min-w-28"
            disabled={!amountValid || adjust.isPending}
            onClick={() => adjust.mutate("use")}
          >
            {t("scan.item.take")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="flex-1 sm:flex-none sm:min-w-28"
            disabled={!amountValid || adjust.isPending}
            onClick={() => adjust.mutate("restock")}
          >
            {t("scan.item.restock")}
          </Button>
        </form>
        {!amountValid ? (
          <p id="scan-item-amount-error" className="text-sm text-destructive">
            {t("scan.item.amountInvalid")}
          </p>
        ) : null}
      </EditableOnly>

      {adjust.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {describe(adjust.error, t("scan.item.failed"))}
        </p>
      ) : (
        <p role="status" aria-live="polite" className="text-sm empty:hidden">
          {message}
        </p>
      )}

      <Link
        href={`/items/${id}` as never}
        className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
      >
        {t("scan.item.open")}
      </Link>
    </div>
  )
}
