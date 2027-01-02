"use client"

import { useDeferredValue, useId, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { GroupSummary } from "@/lib/api/groups"
import type { ShoppingCreate, ShoppingEntry } from "@/lib/api/shopping"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { listItems } from "@/lib/api/items"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useAddToShopping } from "@/lib/hooks/use-shopping"
import { cn } from "@/lib/utils"

const SCOPE_KEY = "ims.shopping.addScope"

/** 上次選的範圍；沒有選過時，有家庭就預設家庭（RO-08：家人的需求不該默默留在個人清單）。 */
function initialScope(scope: string, writable: GroupSummary[]) {
  if (scope !== "all") return scope
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(SCOPE_KEY)
  } catch {
    // 無法使用 localStorage（隱私模式）：用預設值
  }
  if (stored === "personal" || writable.some((group) => group.id === stored)) return stored as string
  return writable[0]?.id ?? "personal"
}

/**
 * 清單上方的一行輸入：打名稱按 Enter 就加入。
 * 打字時列出庫存裡名稱相符的物品，選了就連到那件物品；沒有相符的就先記名稱，入庫時才建檔。
 */
export function ShoppingQuickAdd({ scope, groups, onAdded }: {
  scope: string
  groups: GroupSummary[]
  onAdded: (entry: ShoppingEntry) => void
}) {
  const t = useTranslations("shopping")
  const tp = useTranslations("shoppingPlus")
  const explain = useApiErrorMessage()
  const add = useAddToShopping()
  const token = useAccessToken()
  const id = useId()
  const writable = groups.filter((group) => group.my_role !== "viewer")
  const [name, setName] = useState("")
  const [quantity, setQuantity] = useState("1")
  const [unit, setUnit] = useState("")
  const [chosenScope, setChosenScope] = useState<string | null>(null)
  const [active, setActive] = useState(-1)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<ShoppingCreate | null>(null)
  // 篩選範圍換了就跟著換；在「所有清單」時用上次選的或預設值
  const target = scope !== "all" ? scope : chosenScope ?? initialScope(scope, writable)
  const term = useDeferredValue(name.trim())
  // 不限範圍：要買的東西可能已經在個人或另一個家庭的庫存裡，選到就連過去，不另外開一筆
  const filters = { q: term, ownerScope: "visible" as const, perPage: 6 }
  // 沒打字就不查；鍵值沿用物品清單的，物品有變動時會一起更新
  const items = useQuery({
    queryKey: ["items", filters],
    queryFn: () => listItems(filters, token),
    enabled: token !== null && term.length > 0,
  })
  const matches = term ? (items.data?.items ?? []).filter((item) =>
    !item.household_id || writable.some((group) => group.id === item.household_id)) : []
  const showList = open && matches.length > 0

  function submit(itemIndex: number) {
    if (add.isPending) return
    const typed = name.trim()
    const item = matches[itemIndex] ?? matches.find((match) => match.name.trim().toLowerCase() === typed.toLowerCase())
    if (!item && !typed) {
      setError(t("quickAdd.nameRequired"))
      input.current?.focus()
      return
    }
    const amount = Number(quantity)
    if (!Number.isInteger(amount) || amount < 1) {
      setError(t("quickAdd.quantityInvalid"))
      return
    }
    setError(null)
    const fields = {
      item_id: item?.id,
      item_name: item ? undefined : typed,
      unit: item ? "" : unit.trim(),
      household_id: !item && target !== "personal" ? target : undefined,
      quantity: amount,
      only_if_low: false,
    }
    const last = request.current
    const same = last !== null && (Object.keys(fields) as (keyof typeof fields)[]).every((key) => last[key] === fields[key])
    const command: ShoppingCreate = { ...fields, request_id: same ? last.request_id : crypto.randomUUID() }
    request.current = command
    add.mutate(command, {
      onSuccess: (entry) => {
        toast.success(t("addedNamed", { name: entry.item_name }))
        request.current = null
        setName("")
        setQuantity("1")
        setUnit("")
        setActive(-1)
        setOpen(false)
        onAdded(entry)
        input.current?.focus()
      },
      onError: (failure) => setError(explain(failure, t("addError"))),
    })
  }

  return (
    <form method="post" className="space-y-2" data-testid="shopping-quick-add" onSubmit={(event) => { event.preventDefault(); submit(active) }}>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="relative space-y-1 sm:min-w-48 sm:flex-1">
          <Label htmlFor={`${id}-name`} className="block">{t("quickAdd.label")}</Label>
          <Input id={`${id}-name`} ref={input} value={name} maxLength={200} autoComplete="off" enterKeyHint="done"
            role="combobox" aria-expanded={showList} aria-controls={`${id}-list`} aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 ? `${id}-option-${active}` : undefined}
            aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
            className="h-11" placeholder={t("quickAdd.placeholder")}
            onChange={(event) => { setName(event.target.value); setActive(-1); setOpen(true); setError(null) }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false)
              if (!showList) return
              if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => (index + 1) % matches.length) }
              if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => (index <= 0 ? matches.length - 1 : index - 1)) }
            }} />
          {/* 放在輸入框正下方並浮在清單上，選項不會把版面往下推 */}
          <ul id={`${id}-list`} role="listbox" aria-label={t("quickAdd.matches")} hidden={!showList}
            className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border bg-popover py-1 text-popover-foreground shadow-md">
            {matches.map((item, index) => (
              <li key={item.id} id={`${id}-option-${index}`} role="option" aria-selected={index === active}
                className={cn("flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 text-sm", index === active && "bg-accent")}
                // mousedown 先於 blur：在輸入框失焦收合之前就完成選取
                onMouseDown={(event) => { event.preventDefault(); submit(index) }}
                onMouseEnter={() => setActive(index)}>
                <span className="min-w-0 break-words">{item.name}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {groups.length ? `${groups.find((group) => group.id === item.household_id)?.name ?? t("personal")} · ` : ""}
                  {t("quickAdd.inStock", { quantity: item.quantity, unit: item.unit ?? "" }).trim()}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-quantity`} className="block">{t("quickAdd.quantity")}</Label>
          <Input id={`${id}-quantity`} type="number" inputMode="numeric" min={1} max={2147483647} step={1} required
            className="h-11 w-16 tabular-nums sm:w-20" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-unit`} className="block">{tp("unit")}</Label>
          <Input id={`${id}-unit`} maxLength={32} className="h-11 w-16 sm:w-20" value={unit} onChange={(event) => setUnit(event.target.value)} />
        </div>
        {scope === "all" && writable.length ? (
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor={`${id}-scope`} className="block">{t("quickAdd.scope")}</Label>
            <select id={`${id}-scope`} value={target}
              className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto sm:text-sm"
              onChange={(event) => {
                setChosenScope(event.target.value)
                try {
                  window.localStorage.setItem(SCOPE_KEY, event.target.value)
                } catch {
                  // 記不住也不影響這次加入
                }
              }}>
              {writable.map((group) => <option value={group.id} key={group.id}>{group.name}</option>)}
              <option value="personal">{t("personal")}</option>
            </select>
          </div>
        ) : null}
        <Button type="submit" disabled={add.isPending}
          className={cn("shrink-0", !(scope === "all" && writable.length) && "flex-1 sm:flex-none")}>
          {t(add.isPending ? "saving" : "quickAdd.submit")}
        </Button>
        </div>
      </div>
      {error ? <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p> : null}
    </form>
  )
}
