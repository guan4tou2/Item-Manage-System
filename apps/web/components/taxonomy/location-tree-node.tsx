"use client"

import { ChevronDown, ChevronRight, MoreHorizontal } from "lucide-react"
import type { Route } from "next"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useRef } from "react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import type { TreeFlatNode } from "@/lib/locations/tree"
import { cn } from "@/lib/utils"

/** 預設 kind 鍵（其餘視為自由文字，原樣顯示）。 */
const PRESET_KINDS = ["floor", "room", "shelf", "box", "other"]

/** 拖曳時放開的位置：列的上緣／下緣是排序，中間是放進這個位置。 */
export type DropPosition = "before" | "inside" | "after"

export interface TreeNodeRowProps {
  node: TreeFlatNode
  depth: number
  hasChildren: boolean
  expanded: boolean
  selected: boolean
  dragging: boolean
  dropPosition: DropPosition | null
  dropInvalid: boolean
  /** 桌面才能拖曳與雙擊改名；手機點一下列就展開或收合。 */
  isMobile: boolean
  readOnly?: boolean
  /** 最上層節點旁的共用標示（「家庭共用」「某人共用」）。 */
  sharedLabel?: string
  /** 只有最上層、而且是自己建立的才有：與家庭共用／收回共用。 */
  shareActions?: { label: string; onSelect: () => void }[]
  editing: boolean
  draft: string
  canMoveUp: boolean
  canMoveDown: boolean
  onToggle: () => void
  onSelect: () => void
  onStartEdit: () => void
  onDraftChange: (value: string) => void
  onCommitEdit: () => void
  onCancelEdit: () => void
  onAddChild: () => void
  onDelete: () => void
  onMoveRequest: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  onDragStart: () => void
  onDragOver: (event: React.DragEvent, position: DropPosition) => void
  onDrop: (position: DropPosition) => void
  onDragEnd: () => void
}

function positionOf(event: React.DragEvent): DropPosition {
  const box = event.currentTarget.getBoundingClientRect()
  const offset = event.clientY - box.top
  if (offset < box.height * 0.28) return "before"
  if (offset > box.height * 0.72) return "after"
  return "inside"
}

/** 位置樹的一列：展開收合、行內改名、⋯ 選單（所有寬度都有搬移與排序）、拖放目標。 */
export function TreeNodeRow({
  node,
  depth,
  hasChildren,
  expanded,
  selected,
  dragging,
  dropPosition,
  dropInvalid,
  isMobile,
  readOnly = false,
  sharedLabel,
  shareActions = [],
  editing,
  draft,
  canMoveUp,
  canMoveDown,
  onToggle,
  onSelect,
  onStartEdit,
  onDraftChange,
  onCommitEdit,
  onCancelEdit,
  onAddChild,
  onDelete,
  onMoveRequest,
  onMoveUp,
  onMoveDown,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: TreeNodeRowProps) {
  const t = useTranslations()
  // 行內輸入框要等選單把焦點還回來之後才掛上，否則焦點會被搶走。
  const afterMenuClose = useRef<(() => void) | null>(null)
  const canDrag = !isMobile && !editing && !readOnly

  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={hasChildren ? expanded : undefined}
      aria-selected={selected}
      aria-disabled={dropInvalid || undefined}
      tabIndex={selected ? 0 : -1}
      data-testid={`location-node-${node.id}`}
      data-drop-invalid={dropInvalid || undefined}
      data-drop-position={dropPosition ?? undefined}
      draggable={canDrag}
      onDragStart={canDrag ? onDragStart : undefined}
      onDragOver={(event) => {
        // 這一列自己決定能不能放，不讓外層容器（移到最上層）介入。
        event.stopPropagation()
        onDragOver(event, positionOf(event))
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onDrop(positionOf(event))
      }}
      onDragEnd={canDrag ? onDragEnd : undefined}
      onClick={() => {
        onSelect()
        if (isMobile && hasChildren && !editing) onToggle()
      }}
      onFocus={onSelect}
      className={cn(
        "relative flex min-h-11 items-center gap-1 rounded-sm px-1.5 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
        canDrag && "cursor-grab active:cursor-grabbing",
        selected && "bg-muted hover:bg-muted",
        dropPosition === "inside" && "ring-2 ring-ring",
        dropPosition === "before" &&
          "before:absolute before:inset-x-1 before:top-0 before:h-0.5 before:rounded-full before:bg-primary",
        dropPosition === "after" &&
          "after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary",
        dropInvalid && "cursor-not-allowed opacity-50",
        dragging && "opacity-60",
      )}
      title={dropInvalid ? t("locations.tree.invalidTarget") : undefined}
    >
      {hasChildren ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="hit-area h-8 w-8 shrink-0 [--hit-x:6px] [--hit-y:6px]"
          aria-label={
            expanded
              ? t("locations.tree.collapseNamed", { name: node.name })
              : t("locations.tree.expandNamed", { name: node.name })
          }
          tabIndex={-1}
          onClick={(event) => {
            event.stopPropagation()
            onToggle()
          }}
        >
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </Button>
      ) : (
        <span className="h-8 w-8 shrink-0" aria-hidden />
      )}

      {editing ? (
        <Input
          autoFocus
          value={draft}
          aria-label={t("locations.tree.renameLabel", { name: node.name })}
          onChange={(event) => onDraftChange(event.target.value)}
          onBlur={onCommitEdit}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Enter") onCommitEdit()
            if (event.key === "Escape") onCancelEdit()
          }}
          className="h-9 flex-1"
        />
      ) : (
        <span
          className="min-w-0 flex-1 py-1.5 text-sm [overflow-wrap:anywhere]"
          onDoubleClick={
            canDrag
              ? (event) => {
                  event.stopPropagation()
                  onStartEdit()
                }
              : undefined
          }
        >
          {node.name}
          {node.kind ? (
            <span className="ml-2 text-xs text-muted-foreground">
              {PRESET_KINDS.includes(node.kind) ? t(`locations.kind.${node.kind}`) : node.kind}
            </span>
          ) : null}
        </span>
      )}

      {sharedLabel ? (
        <span data-testid="shared-mark" className="shrink-0 px-1 text-xs text-muted-foreground">
          {sharedLabel}
        </span>
      ) : null}

      {node.item_count > 0 ? (
        <span className="shrink-0 px-1 text-xs tabular-nums text-muted-foreground">
          {t("locations.tree.itemCount", { count: node.item_count })}
        </span>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="hit-area h-8 w-8 shrink-0 [--hit-x:6px] [--hit-y:6px]"
            aria-label={t("locations.tree.moreActions", { name: node.name })}
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            const next = afterMenuClose.current
            if (!next) return
            event.preventDefault()
            afterMenuClose.current = null
            next()
          }}
        >
          {readOnly ? null : (
            <>
              <DropdownMenuItem onSelect={() => { afterMenuClose.current = onAddChild }}>
                {t("locations.tree.addChild")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { afterMenuClose.current = onStartEdit }}>
                {t("locations.tree.rename")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onMoveRequest}>{t("locations.tree.moveTo")}</DropdownMenuItem>
              <DropdownMenuItem disabled={!canMoveUp} onSelect={onMoveUp}>
                {t("locations.tree.moveUp")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canMoveDown} onSelect={onMoveDown}>
                {t("locations.tree.moveDown")}
              </DropdownMenuItem>
              {shareActions.map((action) => (
                <DropdownMenuItem key={action.label} onSelect={action.onSelect}>
                  {action.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem asChild>
            <Link
              href={`/items?location=${node.id}` as Route}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {t("locations.tree.viewItems")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link
              href={`/locations/${node.id}/plan` as Route}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {t("locations.plan.title")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link
              href={`/locations/labels?ids=${node.id}` as Route}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {t("locations.tree.printLabel")}
            </Link>
          </DropdownMenuItem>
          {readOnly ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>
                {t("locations.tree.delete")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
