"use client"

import { useMutation, useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useFormatter, useTranslations } from "next-intl"
import { useId, useRef, useState } from "react"

import { LocationSelect } from "@/components/locations/location-select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { getApiErrorDetail, isApiError, NetworkError } from "@/lib/api/client"
import { getStockLocations, relocateStock, type StockRelocation } from "@/lib/api/inventory"
import { useAccessToken } from "@/lib/auth/use-auth"

export function StockLocations({
  itemId, quantity, disabled, refresh,
}: { itemId: string; quantity: number; disabled: boolean; refresh: () => Promise<void> }) {
  const t = useTranslations("inventory")
  const tf = useTranslations("foodPlus")
  const format = useFormatter()
  const token = useAccessToken()
  const id = useId()
  const [location, setLocation] = useState<number | null>(null)
  const [amount, setAmount] = useState("1")
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [retry, setRetry] = useState<StockRelocation | null>(null)
  const writing = useRef(false)
  const locations = useQuery({
    queryKey: ["inventory", "locations", itemId],
    queryFn: () => getStockLocations(itemId, token),
    enabled: token !== null,
  })
  const relocation = useMutation({
    mutationFn: (body: StockRelocation) => relocateStock(itemId, body, token),
    onSuccess: (result) => {
      setRetry(null)
      setMessage(t("locations.moved", { quantity: result.source_quantity }))
      return refresh()
    },
    onError: (err, body) => {
      setRetry(err instanceof NetworkError || (isApiError(err) && err.status >= 500) ? body : null)
      const detail = getApiErrorDetail(err)
      if (detail === "insufficient_quantity") setError(t("actions.insufficient"))
      else if (detail === "destination_stock_conflict") setError(t("locations.conflict"))
      else if (detail === "relocation_requires_unopened") setError(tf("unopenedToMove"))
      else setError(t("locations.moveFailed"))
    },
  })

  async function move(body: StockRelocation) {
    if (disabled || writing.current) return
    writing.current = true
    setMessage("")
    setError("")
    try {
      await relocation.mutateAsync(body)
    } catch {
      // Mutation errors are shown next to the relocation form.
    } finally {
      writing.current = false
    }
  }

  const data = locations.data
  if (data && !data.can_relocate && data.positions.length === 1 && data.positions[0]?.item_ids.length === 1) return null
  const locked = disabled || relocation.isPending || retry !== null
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-2 border-t pt-4">
      <h2 id={`${id}-title`} className="text-sm font-semibold">{t("locations.title")}</h2>
      {!data && locations.isPending && <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>}
      {locations.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{t("locations.loadFailed")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void locations.refetch()}>{t("retry")}</Button>
        </div>
      )}
      {data && (
        <>
          <p className="text-sm tabular-nums">{t("locations.total", { total: data.total, unit: data.unit || t("actions.baseUnit") })}</p>
          <ul className="divide-y">
            {data.positions.map((position) => {
              const name = position.location_name || t("locations.unassigned")
              const [firstId] = position.item_ids
              return (
                <li key={position.location_id ?? "unassigned"} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                  {position.item_ids.length === 1 && firstId !== itemId ? (
                    <Link href={`/items/${firstId}`} className="inline-flex min-h-11 min-w-0 items-center break-all underline-offset-4 hover:underline">{name}</Link>
                  ) : <span className="min-w-0 break-words">{name}</span>}
                  <span className="shrink-0 tabular-nums">{format.number(position.quantity)}</span>
                </li>
              )
            })}
          </ul>
          {data.can_relocate && (
            <details className="border-t">
              <summary className="cursor-pointer py-3 text-sm font-medium">{t("locations.move")}</summary>
              <form method="post" onSubmit={(event) => {
                event.preventDefault()
                if (locked || location == null || location === data.current_location_id) return
                void move({ request_id: crypto.randomUUID(), location_id: location, amount: Number(amount) })
              }}>
                <fieldset disabled={locked} className="grid gap-3 pb-2 sm:grid-cols-2">
                  <div className="space-y-2" role="group" aria-labelledby={`${id}-destination`}>
                    <p id={`${id}-destination`} className="text-sm font-medium leading-none">{t("locations.destination")}</p>
                    <LocationSelect value={location} onChange={setLocation} allowNone={false} label={t("locations.destination")} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`${id}-amount`}>{t("actions.amount")}</Label>
                    <Input id={`${id}-amount`} type="number" min={1} max={quantity} inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} className="tabular-nums" required />
                  </div>
                  <Button type="submit" variant="outline" className="justify-self-start"
                    disabled={locked || quantity === 0 || location == null || location === data.current_location_id}>{t("locations.submit")}</Button>
                </fieldset>
              </form>
            </details>
          )}
          {(relocation.isPending || message) && <p role="status" className="text-sm tabular-nums text-muted-foreground">{relocation.isPending ? t("loading") : message}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {retry && <Button type="button" variant="outline" size="sm" disabled={disabled || relocation.isPending} onClick={() => void move(retry)}>{t("retry")}</Button>}
        </>
      )}
    </section>
  )
}
