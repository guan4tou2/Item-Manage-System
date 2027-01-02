"use client"

import { MoreHorizontal } from "lucide-react"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { TagReadWithCount } from "@/lib/api/tags"

import type { EditState } from "./tags-panel"

interface TagRowProps {
  tag: TagReadWithCount
  allTags: TagReadWithCount[]
  edit: EditState
  readOnly: boolean
  onEditChange: (state: EditState) => void
  onRenameSubmit: (tag: TagReadWithCount, draft: string) => void
  onMergeRequest: (source: TagReadWithCount, targetId: number) => void
  onDelete: (tag: TagReadWithCount) => void
  renamePending: boolean
}

/** 標籤的一列：名稱、使用的物品數，以及「⋯」裡的改名、合併、刪除。 */
export function TagRow({
  tag,
  allTags,
  edit,
  readOnly,
  onEditChange,
  onRenameSubmit,
  onMergeRequest,
  onDelete,
  renamePending,
}: TagRowProps) {
  const t = useTranslations()
  const afterMenuClose = useRef<(() => void) | null>(null)
  const isRenaming = edit.kind === "rename" && edit.id === tag.id
  const isMerging = edit.kind === "merge" && edit.id === tag.id
  const cancel = () => onEditChange({ kind: "none" })

  if (isRenaming) {
    return (
      <li>
        <form method="post"
          className="flex flex-wrap items-center gap-2 py-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            onRenameSubmit(tag, edit.draft)
          }}
        >
          <Input
            autoFocus
            className="min-w-40 flex-1"
            value={edit.draft}
            aria-label={t("taxonomy.tags.renameLabel", { name: tag.name })}
            onChange={(event) => onEditChange({ kind: "rename", id: tag.id, draft: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape") cancel()
            }}
          />
          <Button type="submit" size="sm" disabled={renamePending || !edit.draft.trim()}>
            {t("taxonomy.save")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={cancel}>
            {t("taxonomy.cancel")}
          </Button>
        </form>
      </li>
    )
  }

  return (
    <li>
      <div className="flex min-h-11 items-center gap-3">
        <span className="min-w-0 flex-1 py-1.5 text-sm [overflow-wrap:anywhere]">{tag.name}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {tag.item_count > 0
            ? t("taxonomy.tags.itemCount", { count: tag.item_count })
            : t("taxonomy.tags.unused")}
        </span>
        {readOnly ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="hit-area h-8 w-8 shrink-0 [--hit-x:6px] [--hit-y:6px]"
                aria-label={t("taxonomy.moreActions", { name: tag.name })}
                data-row-menu={`tag-${tag.id}`}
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
              <DropdownMenuItem
                onSelect={() => {
                  afterMenuClose.current = () => onEditChange({ kind: "rename", id: tag.id, draft: tag.name })
                }}
              >
                {t("taxonomy.rename")}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={allTags.length < 2}
                onSelect={() => {
                  afterMenuClose.current = () => onEditChange({ kind: "merge", id: tag.id, targetId: "" })
                }}
              >
                {t("taxonomy.tags.merge")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => onDelete(tag)}
              >
                {t("taxonomy.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {isMerging ? (
        <form method="post"
          className="flex flex-wrap items-center gap-2 pb-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (edit.targetId) onMergeRequest(tag, Number(edit.targetId))
          }}
        >
          <Select
            value={edit.targetId}
            onValueChange={(targetId) => onEditChange({ kind: "merge", id: tag.id, targetId })}
          >
            <SelectTrigger
              className="min-w-40 flex-1"
              aria-label={t("taxonomy.tags.mergeLabel", { name: tag.name })}
            >
              <SelectValue placeholder={t("taxonomy.tags.selectTarget")} />
            </SelectTrigger>
            <SelectContent>
              {allTags
                .filter((candidate) => candidate.id !== tag.id)
                .map((candidate) => (
                  <SelectItem key={candidate.id} value={String(candidate.id)}>
                    {candidate.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Button type="submit" size="sm" disabled={!edit.targetId}>
            {t("taxonomy.tags.mergeSubmit")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={cancel}>
            {t("taxonomy.cancel")}
          </Button>
        </form>
      ) : null}
    </li>
  )
}
