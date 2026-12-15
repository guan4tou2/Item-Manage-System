"use client"

import { Plus, Search } from "lucide-react"
import { useDeferredValue, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { GroupSummary } from "@/lib/api/groups"
import type { ShoppingCreate, ShoppingEntry } from "@/lib/api/shopping"
import { useItems } from "@/lib/hooks/use-items"
import { useAddToShopping } from "@/lib/hooks/use-shopping"

function AddForm({ scope, groups, onClose, onAdded }: {
  scope: string
  groups: GroupSummary[]
  onClose: () => void
  onAdded: (entry: ShoppingEntry) => void
}) {
  const t = useTranslations("shopping")
  const tp = useTranslations("shoppingPlus")
  const add = useAddToShopping()
  const [unlisted, setUnlisted] = useState(false)
  const [name, setName] = useState("")
  const [unit, setUnit] = useState("")
  const [store, setStore] = useState("")
  const [newScope, setNewScope] = useState(scope === "all" ? "personal" : scope)
  const [search, setSearch] = useState("")
  const term = useDeferredValue(search.trim())
  const [selected, setSelected] = useState("")
  const [quantity, setQuantity] = useState("1")
  const request = useRef<ShoppingCreate | null>(null)
  const items = useItems({
    q: term,
    ownerScope: scope === "personal" ? "private" : "visible",
    householdId: scope === "all" || scope === "personal" ? undefined : scope,
    perPage: 20,
  })
  const groupsById = new Map(groups.map((group) => [group.id, group]))
  const matches = (items.data?.items ?? []).filter((item) =>
    !item.household_id || (groupsById.has(item.household_id) && groupsById.get(item.household_id)?.my_role !== "viewer"),
  )
  const chosen = matches.find((item) => item.id === selected)

  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if ((!chosen && !unlisted) || add.isPending) return
      const amount = Number(quantity)
      const last = request.current
      const fields = {
        item_id: unlisted ? undefined : chosen?.id,
        item_name: unlisted ? name.trim() : undefined,
        unit: unlisted ? unit.trim() : "",
        household_id: unlisted && newScope !== "personal" ? newScope : undefined,
        store: store.trim() || undefined,
        quantity: amount, only_if_low: false,
      }
      const requestId = last && Object.entries(fields).every(([key, value]) =>
        last[key as keyof ShoppingCreate] === value) ? last.request_id : crypto.randomUUID()
      const command = { ...fields, request_id: requestId }
      request.current = command
      add.mutate(command, {
        onSuccess: (entry) => {
          toast.success(t("added"))
          onAdded(entry)
        },
        onError: () => toast.error(t("addError")),
      })
    }}>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("item")}>
        <Button type="button" variant={unlisted ? "outline" : "secondary"} aria-pressed={!unlisted}
          onClick={() => { setUnlisted(false); setQuantity("1") }}>{tp("existingItem")}</Button>
        <Button type="button" variant={unlisted ? "secondary" : "outline"} aria-pressed={unlisted}
          onClick={() => { setUnlisted(true); setQuantity("1") }}>{tp("unlistedItem")}</Button>
      </div>
      {unlisted ? (
        <>
          <p className="text-sm text-muted-foreground">{tp("createsAtReceipt")}</p>
          <Label className="block space-y-2">
            <span>{tp("itemName")}</span>
            <Input value={name} onChange={(event) => setName(event.target.value)} required maxLength={200} />
          </Label>
          <div className="grid grid-cols-2 gap-3">
            <Label className="block space-y-2">
              <span>{tp("unit")}</span>
              <Input value={unit} onChange={(event) => setUnit(event.target.value)} maxLength={32} />
            </Label>
            <Label className="block space-y-2">
              <span>{t("scope")}</span>
              <select value={newScope} onChange={(event) => setNewScope(event.target.value)}
                className="h-10 w-full rounded-md border bg-background px-2 text-sm">
                <option value="personal">{t("personal")}</option>
                {groups.filter((group) => group.my_role !== "viewer").map((group) => (
                  <option value={group.id} key={group.id}>{group.name}</option>
                ))}
              </select>
            </Label>
          </div>
        </>
      ) : (
        <>
      <Label className="block space-y-2">
        <span>{t("searchItems")}</span>
        <span className="relative block">
          <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Input type="search" className="h-11 pl-9" value={search} onChange={(event) => {
            setSearch(event.target.value)
            setSelected("")
          }} />
        </span>
      </Label>
      <Label className="block space-y-2">
        <span>{t("item")}</span>
        <select value={selected} required
          className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring"
          onChange={(event) => {
            const item = matches.find((match) => match.id === event.target.value)
            setSelected(event.target.value)
            setQuantity(String(item ? Math.max(1, (item.target_quantity ?? item.min_quantity ?? item.quantity) - item.quantity) : 1))
          }}>
          <option value="">{t("chooseItem")}</option>
          {matches.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.household_id ? groupsById.get(item.household_id)?.name : t("personal")}
            </option>
          ))}
        </select>
      </Label>
      {items.isLoading ? <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p> : null}
      {items.isError ? (
        <Button type="button" variant="outline" onClick={() => void items.refetch()}>{t("retry")}</Button>
      ) : null}
      {!items.isLoading && !items.isError && matches.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noMatchingItems")}</p>
      ) : null}
        </>
      )}
      <Label className="block space-y-2">
        <span>{tp("store")}</span>
        <Input value={store} onChange={(event) => setStore(event.target.value)} maxLength={100} />
      </Label>
      <Label className="block space-y-2">
        <span>{t("requestedQuantity")}{!unlisted && chosen?.unit ? ` (${chosen.unit})` : ""}</span>
        <Input type="number" inputMode="numeric" min={1} max={2147483647} step={1} required className="h-11 tabular-nums"
          value={quantity} onChange={(event) => setQuantity(event.target.value)} />
      </Label>
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={add.isPending}>{t("close")}</Button>
        <Button type="submit" disabled={(unlisted ? !name.trim() : !chosen) || add.isPending}>{t(add.isPending ? "saving" : "add")}</Button>
      </DialogFooter>
    </form>
  )
}

export function ManualShoppingDialog({ scope, groups, onAdded }: {
  scope: string
  groups: GroupSummary[]
  onAdded: (entry: ShoppingEntry) => void
}) {
  const t = useTranslations("shopping")
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button"><Plus aria-hidden /> {t("manualAdd")}</Button>
      </DialogTrigger>
      {open ? (
        <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
          <DialogHeader>
            <DialogTitle>{t("manualAdd")}</DialogTitle>
            <DialogDescription>{t("manualHelp")}</DialogDescription>
          </DialogHeader>
          <AddForm scope={scope} groups={groups} onClose={() => setOpen(false)} onAdded={(entry) => {
            setOpen(false)
            onAdded(entry)
          }} />
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
