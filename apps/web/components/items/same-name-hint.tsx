"use client"

import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"

import { listItems } from "@/lib/api/items"
import { useAccessToken } from "@/lib/auth/use-auth"

const WAIT_MS = 400

const normalize = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()

/**
 * 新增物品時，家裡已經有同名的就在名稱下方說一聲，並連到那一件。只提醒，不擋存檔：
 * 同名的兩件東西很常見（兩個房間各一台電扇）。查不到或離線時什麼都不顯示。
 */
export function SameNameHint({ name }: { name: string }) {
  const t = useTranslations("items.form")
  const token = useAccessToken()
  const [settled, setSettled] = useState("")
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(name.trim()), WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [name])
  const query = useQuery({
    queryKey: ["items", "same-name", settled],
    queryFn: () => listItems({ q: settled, perPage: 100 }, token),
    enabled: token !== null && settled !== "",
    retry: false,
    staleTime: 30_000,
  })
  const current = settled !== "" && normalize(name) === normalize(settled)
  const same = current ? (query.data?.items ?? []).filter((item) => normalize(item.name) === normalize(settled)) : []
  const [first] = same
  const place = first?.location?.path
  const stock = first && { name: first.name, quantity: first.quantity, unit: first.unit ?? "" }

  return (
    <div aria-live="polite" className="text-sm text-muted-foreground empty:hidden" data-testid="same-name-hint">
      {first && stock ? (
        <>
          <p className="[overflow-wrap:anywhere]">
            {same.length > 1
              ? t("sameNameMany", { count: same.length, name: first.name })
              : place ? t("sameName", { ...stock, location: place }) : t("sameNameNoLocation", stock)}
          </p>
          <Link
            href={(same.length > 1 ? `/items?q=${encodeURIComponent(first.name)}` : `/items/${first.id}`) as never}
            className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
          >
            {t("sameNameView")}
          </Link>
        </>
      ) : null}
    </div>
  )
}
