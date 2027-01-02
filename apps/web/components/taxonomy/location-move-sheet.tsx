"use client"

import { useTranslations } from "next-intl"
import { useMemo, useState } from "react"

import { SharedMark } from "@/components/taxonomy/sharing"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { canMove, searchNodes, type TreeFlatNode } from "@/lib/locations/tree"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  node: TreeFlatNode | null
  flat: TreeFlatNode[]
  onConfirm: (parentId: number | null) => void
  pending?: boolean
  /** 手機從下方滑出，桌面從右側。 */
  side?: "bottom" | "right"
}

/** 搬移位置（所有寬度都用這個，不必拖曳）：搜尋完整路徑後點選目標；自己與自己的下層不可選。 */
export function LocationMoveSheet({
  open,
  onOpenChange,
  node,
  flat,
  onConfirm,
  pending = false,
  side = "bottom",
}: Props) {
  const t = useTranslations()
  const a11y = useTranslations("a11y")
  const [query, setQuery] = useState("")
  const targets = useMemo(() => {
    if (!node) return []
    return searchNodes(flat, query).filter((candidate) => candidate.id !== node.id)
  }, [flat, node, query])

  if (!node) return null

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={side}
        closeLabel={a11y("dismissDialog")}
        className={side === "bottom" ? "max-h-[80vh] overflow-y-auto" : "overflow-y-auto"}
      >
        <SheetHeader>
          <SheetTitle>{t("locations.move.title", { name: node.name })}</SheetTitle>
        </SheetHeader>
        <div className="space-y-3 py-3">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("locations.move.searchPlaceholder")}
            aria-label={t("locations.move.searchPlaceholder")}
          />
          <ul className="space-y-1">
            {canMove(flat, node.id, null) ? (
              <li>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full justify-start"
                  disabled={pending}
                  onClick={() => onConfirm(null)}
                >
                  {t("locations.move.toRoot")}
                </Button>
              </li>
            ) : null}
            {targets.map((candidate) => {
              const allowed = canMove(flat, node.id, candidate.id)
              return (
                <li key={candidate.id}>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 w-full justify-start"
                    disabled={!allowed || pending}
                    aria-disabled={!allowed}
                    title={allowed ? undefined : t("locations.tree.invalidTarget")}
                    onClick={() => onConfirm(candidate.id)}
                  >
                    <span className="min-w-0 truncate">{candidate.path.split(" / ").join(" › ")}</span>
                    <SharedMark node={candidate} />
                    {!allowed ? (
                      <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                        {t("locations.move.invalid")}
                      </span>
                    ) : null}
                  </Button>
                </li>
              )
            })}
          </ul>
        </div>
      </SheetContent>
    </Sheet>
  )
}
