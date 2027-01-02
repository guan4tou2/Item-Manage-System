"use client"

import { forwardRef, type CSSProperties, type HTMLAttributes } from "react"
import { GripVertical, MoreHorizontal } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import type { ListEntry } from "@/lib/api/lists"
import { formatCurrency } from "@/lib/format/currency"
import { cn } from "@/lib/utils"

export interface ListEntryRowProps {
  entry: ListEntry
  onToggle: (id: string) => void
  onDelete: (id: string) => void
  /** 不用拖曳也能調整順序（鍵盤、觸控、輔助科技）：-1 上移、1 下移。 */
  onMove?: (id: string, direction: -1 | 1) => void
  canMoveUp?: boolean
  canMoveDown?: boolean
  dragHandleProps?: HTMLAttributes<HTMLElement>
  /** 唯讀檢視：只顯示狀態，沒有排序、勾選與刪除。 */
  readOnly?: boolean
  style?: CSSProperties
}

/** 清單的一列：整列（名稱與核取方塊）都能點來勾選。 */
export const ListEntryRow = forwardRef<HTMLLIElement, ListEntryRowProps>(function ListEntryRow(
  { entry, onToggle, onDelete, onMove, canMoveUp, canMoveDown, dragHandleProps, readOnly = false, style },
  ref,
) {
  const t = useTranslations()
  const locale = useLocale()
  const meta = [
    entry.quantity !== null && entry.quantity > 1 ? `×${entry.quantity}` : null,
    entry.price !== null ? formatCurrency(entry.price, "TWD", locale) : null,
    entry.note,
  ].filter(Boolean)

  return (
    <li ref={ref} style={style} className="flex items-center gap-1 bg-card px-1 sm:px-2">
      {dragHandleProps ? (
        <button
          type="button"
          {...dragHandleProps}
          aria-label={t("lists.entry.reorder", { name: entry.name })}
          className="inline-flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
      ) : null}
      <label className={cn("flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2", readOnly ? "pl-2" : "cursor-pointer")}>
        <Checkbox
          checked={entry.is_done}
          disabled={readOnly}
          onCheckedChange={() => onToggle(entry.id)}
          aria-label={entry.name}
        />
        <span className="min-w-0 flex-1">
          <span className={cn("block break-words text-sm font-medium", entry.is_done && "text-muted-foreground line-through")}>
            {entry.name}
          </span>
          {meta.length ? (
            <span className="block break-words text-sm text-muted-foreground tabular-nums">{meta.join(" · ")}</span>
          ) : null}
        </span>
      </label>
      {readOnly ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" aria-label={t("lists.entry.more", { name: entry.name })}>
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onMove ? (
              <>
                <DropdownMenuItem className="min-h-11" disabled={!canMoveUp} onSelect={() => onMove(entry.id, -1)}>
                  {t("lists.entry.moveUp")}
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11" disabled={!canMoveDown} onSelect={() => onMove(entry.id, 1)}>
                  {t("lists.entry.moveDown")}
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuItem className="min-h-11" onSelect={() => onDelete(entry.id)}>
              {t("lists.entry.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  )
})
