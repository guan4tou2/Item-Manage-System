"use client"

import { ArrowDownAZ, ChevronDown, ChevronRight, Minus, Plus } from "lucide-react"
import { formatQuantity } from "@/lib/format/quantity"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Fragment, useState } from "react"

import { ExpiryBadge } from "./expiry-badge"
import { ListRow, RowList } from "@/components/common/list-row"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table"
import type { ItemFilters, ItemRead } from "@/lib/api/items"
import { useBatches } from "@/lib/hooks/use-batches"
import { useIsMobile } from "@/lib/hooks/use-is-mobile"
import { truncatePath } from "@/lib/locations/tree"

export type QuickAdjust = "use" | "restock"

interface ItemsTableProps {
  items: ItemRead[]
  selectedIds?: string[]
  onSelectionChange?: (ids: string[]) => void
  getRowDisabled?: (item: ItemRead) => boolean
  /** 手機：列首的核取方塊只在「選取」模式出現，平常讓出寬度給名稱。桌面一律顯示。 */
  selecting?: boolean
  /** 到期檢視：可展開批次。 */
  expiryMode?: boolean
  /** 取用 1／補貨 1；未提供時不顯示數量按鈕（檢視者）。 */
  onAdjust?: (item: ItemRead, kind: QuickAdjust) => void
  canAdjust?: (item: ItemRead) => boolean
  /** 正在送出調整的物品；該列的按鈕暫時停用，避免連點送出兩次。 */
  adjustingId?: string | null
  sort?: ItemFilters["sort"]
  onSortChange?: (sort: ItemFilters["sort"]) => void
}

function quantityText(item: ItemRead) {
  return formatQuantity(item.quantity, item.unit)
}

function isLow(item: ItemRead) {
  return item.min_quantity != null && item.quantity < item.min_quantity
}

/**
 * 物品清單。手機（< md）是 `ListRow` 收據行：名稱、位置、數量與一枚狀態；
 * md 以上是表格，欄位對齊、名稱可排序。兩種寬度都能直接取用 1 或補貨 1。
 */
export function ItemsTable({
  items,
  selectedIds,
  onSelectionChange,
  getRowDisabled,
  selecting = false,
  expiryMode = false,
  onAdjust,
  canAdjust,
  adjustingId = null,
  sort,
  onSortChange,
}: ItemsTableProps) {
  const t = useTranslations()
  const isMobile = useIsMobile()
  const [expandedIds, setExpandedIds] = useState<string[]>([])
  const selectionEnabled = selectedIds !== undefined && onSelectionChange !== undefined
  const selectedSet = new Set(selectedIds ?? [])
  const selectableIds = items
    .filter((item) => !getRowDisabled?.(item))
    .map((item) => item.id)
  const selectedSelectableIds = selectableIds.filter((id) => selectedSet.has(id))
  const allSelected = selectableIds.length > 0 && selectedSelectableIds.length === selectableIds.length
  const someSelected = selectedSelectableIds.length > 0 && !allSelected

  const updateSelection = (ids: string[]) => {
    onSelectionChange?.(Array.from(new Set(ids)))
  }

  const toggleItem = (id: string, checked: boolean) => {
    if (checked) {
      updateSelection([...(selectedIds ?? []), id])
      return
    }
    updateSelection((selectedIds ?? []).filter((selectedId) => selectedId !== id))
  }

  const toggleAll = (checked: boolean) => {
    if (checked) {
      updateSelection([...(selectedIds ?? []), ...selectableIds])
      return
    }
    updateSelection((selectedIds ?? []).filter((selectedId) => !selectableIds.includes(selectedId)))
  }

  const toggleExpanded = (id: string) => {
    setExpandedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }

  const status = (item: ItemRead) =>
    item.track_batches && item.soonest_expiry ? (
      <ExpiryBadge date={item.soonest_expiry} fallback="none" />
    ) : null

  /** 借出狀態直接讀物品上的欄位（RO-13）：逾期用警示色，其餘只說借出中。 */
  const loan = (item: ItemRead) =>
    item.loan_overdue ? (
      <span data-testid="loan-overdue" className="text-xs font-medium text-destructive">{t("items.detail.loanOverdue")}</span>
    ) : item.loans_active > 0 ? (
      <span data-testid="loan-active" className="text-xs text-muted-foreground">{t("items.detail.onLoan")}</span>
    ) : null

  const lowStock = (item: ItemRead) =>
    isLow(item) ? <span className="text-xs font-medium text-warning">{t("items.list.lowStock")}</span> : null

  const adjustButtons = (item: ItemRead, size: string) => {
    if (!onAdjust || !(canAdjust?.(item) ?? true)) return null
    const busy = adjustingId === item.id
    return (
      <>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={size}
          aria-label={t("items.list.consumeOneAria", { name: item.name })}
          disabled={busy || item.quantity <= 0}
          onClick={() => onAdjust(item, "use")}
        >
          <Minus className="size-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={size}
          aria-label={t("items.list.restockOneAria", { name: item.name })}
          disabled={busy}
          onClick={() => onAdjust(item, "restock")}
        >
          <Plus className="size-4" aria-hidden="true" />
        </Button>
      </>
    )
  }

  const expandButton = (item: ItemRead, size: string) => {
    if (!expiryMode || !item.track_batches) return null
    const expanded = expandedIds.includes(item.id)
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={size}
        aria-expanded={expanded}
        aria-label={
          expanded
            ? t("items.list.collapseBatchesOf", { name: item.name })
            : t("items.list.expandBatchesOf", { name: item.name })
        }
        onClick={() => toggleExpanded(item.id)}
      >
        {expanded ? (
          <ChevronDown className="size-4" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-4" aria-hidden="true" />
        )}
      </Button>
    )
  }

  if (isMobile) {
    return (
      <RowList aria-label={t("nav.items")} data-testid="items-rows">
        {items.map((item) => {
          const expanded = expiryMode && expandedIds.includes(item.id)
          const where = [item.location?.path, item.category?.name].filter(Boolean).join(" · ")
          return (
            <Fragment key={item.id}>
              <ListRow
                href={`/items/${item.id}`}
                title={item.name}
                subtitle={where || undefined}
                value={quantityText(item)}
                badge={status(item) ?? (item.loan_overdue ? loan(item) : (lowStock(item) ?? loan(item)))}
                leading={
                  selectionEnabled && selecting ? (
                    <span className="grid size-11 place-items-center">
                      <Checkbox
                        aria-label={t("items.list.selectItem", { name: item.name })}
                        checked={selectedSet.has(item.id)}
                        disabled={Boolean(getRowDisabled?.(item))}
                        onCheckedChange={(checked) => toggleItem(item.id, checked === true)}
                      />
                    </span>
                  ) : undefined
                }
                actions={
                  selecting ? undefined : (
                    <>
                      {expandButton(item, "size-11")}
                      {adjustButtons(item, "size-11")}
                    </>
                  )
                }
              />
              {expanded ? (
                <li className="pb-3 pl-1" data-testid="items-table-batches-cell">
                  <ItemBatchesPreview itemId={item.id} />
                </li>
              ) : null}
            </Fragment>
          )
        })}
      </RowList>
    )
  }

  const showActions = Boolean(onAdjust) || expiryMode
  const columnCount = 5 + (selectionEnabled ? 1 : 0) + (showActions ? 1 : 0)
  const nameSorted = sort === "name_asc"

  return (
    <Table className="table-fixed overflow-hidden rounded-lg border bg-card [&_td]:py-1.5">
      <TableHeader>
        <TableRow>
          {selectionEnabled ? (
            <TableHead scope="col" className="w-12">
              <Checkbox
                aria-label={t("items.list.selectAll")}
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                disabled={selectableIds.length === 0}
                onCheckedChange={(checked) => toggleAll(checked === true)}
              />
            </TableHead>
          ) : null}
          <TableHead scope="col" className="w-[30%]" aria-sort={nameSorted ? "ascending" : "none"}>
            {onSortChange ? (
              <button
                type="button"
                className="-mx-2 inline-flex min-h-9 items-center gap-1 rounded-sm px-2 hover:bg-accent hover:text-accent-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onSortChange(nameSorted ? undefined : "name_asc")}
              >
                {t("items.list.columnName")}
                <ArrowDownAZ
                  aria-hidden="true"
                  className={nameSorted ? "size-4 text-foreground" : "size-4 opacity-40"}
                />
                <span className="sr-only">
                  {nameSorted ? t("items.list.sortedByName") : t("items.list.sortByName")}
                </span>
              </button>
            ) : (
              t("items.list.columnName")
            )}
          </TableHead>
          <TableHead scope="col">{t("items.list.columnCategory")}</TableHead>
          <TableHead scope="col">{t("items.list.columnLocation")}</TableHead>
          <TableHead scope="col" className="w-28 text-right">{t("items.list.columnQuantity")}</TableHead>
          <TableHead scope="col" className="hidden lg:table-cell">{t("items.list.columnTags")}</TableHead>
          {showActions ? (
            <TableHead scope="col" className={expiryMode ? "w-36" : "w-24"}>
              <span className="sr-only">{t("items.list.columnActions")}</span>
            </TableHead>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => {
          const selected = selectedSet.has(item.id)
          const expanded = expiryMode && expandedIds.includes(item.id)
          return (
            <Fragment key={item.id}>
              <TableRow data-state={selected ? "selected" : undefined}>
                {selectionEnabled ? (
                  <TableCell>
                    <Checkbox
                      aria-label={t("items.list.selectItem", { name: item.name })}
                      checked={selected}
                      disabled={Boolean(getRowDisabled?.(item))}
                      onCheckedChange={(checked) => toggleItem(item.id, checked === true)}
                    />
                  </TableCell>
                ) : null}
                <TableCell data-testid="items-table-name-cell">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <Link
                      className="min-w-0 rounded-sm font-medium underline-offset-2 [overflow-wrap:anywhere] hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                      href={`/items/${item.id}`}
                    >
                      {item.name}
                    </Link>
                    {status(item)}
                    {loan(item)}
                  </div>
                </TableCell>
                <TableCell className="[overflow-wrap:anywhere]" data-testid="items-table-category-cell">
                  {item.category?.name ?? <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="[overflow-wrap:anywhere]" data-testid="items-table-location-cell">
                  {item.location ? (
                    <span title={item.location.path}>{truncatePath(item.location.path)}</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums" data-testid="items-table-quantity-cell">
                  <span className="block [overflow-wrap:anywhere]">{quantityText(item)}</span>
                  {lowStock(item)}
                </TableCell>
                <TableCell
                  className="hidden text-muted-foreground [overflow-wrap:anywhere] lg:table-cell"
                  data-testid="items-table-tags-cell"
                >
                  {item.tags.map((tag) => tag.name).join("、")}
                </TableCell>
                {showActions ? (
                  <TableCell data-testid="items-table-actions-cell">
                    <div className="flex items-center justify-end gap-1">
                      {expandButton(item, "size-9")}
                      {adjustButtons(item, "size-9")}
                    </div>
                  </TableCell>
                ) : null}
              </TableRow>
              {expanded ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={columnCount} className="bg-muted/40" data-testid="items-table-batches-cell">
                    <ItemBatchesPreview itemId={item.id} />
                  </TableCell>
                </TableRow>
              ) : null}
            </Fragment>
          )
        })}
      </TableBody>
    </Table>
  )
}

function ItemBatchesPreview({ itemId }: { itemId: string }) {
  const t = useTranslations()
  const batches = useBatches(itemId)

  if (batches.isLoading) {
    return <Skeleton className="h-6 w-40" />
  }
  if (batches.isError) {
    return <p role="alert" className="text-xs text-destructive">{t("items.list.batchesLoadFailed")}</p>
  }

  const active = (batches.data ?? []).filter(
    (batch) => batch.quantity > 0 && !batch.is_depleted,
  )
  if (active.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("items.list.noActiveBatches")}</p>
  }

  return (
    <ul className="space-y-1">
      {active.map((batch) => (
        <li key={batch.id} className="flex flex-wrap items-center gap-2 text-xs">
          <span className="tabular-nums">
            {t("items.batches.remaining", { count: batch.quantity })}
          </span>
          {batch.expiry_date ? <ExpiryBadge date={batch.expiry_date} /> : null}
          {batch.note ? <span className="text-muted-foreground">{batch.note}</span> : null}
        </li>
      ))}
    </ul>
  )
}
