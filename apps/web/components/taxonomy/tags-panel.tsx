"use client"

import { useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"

import { BlockError, BlockLoading } from "@/components/common/block-state"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { isApiError } from "@/lib/api/client"
import type { TagReadWithCount } from "@/lib/api/tags"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useFamilyScope } from "@/lib/hooks/use-family-scope"
import { rowMenuTrigger, useReturnFocus } from "@/lib/hooks/use-return-focus"
import {
  useDeleteTag,
  useMergeTag,
  usePruneOrphanTags,
  useRenameTag,
  useTagsWithCounts,
} from "@/lib/hooks/use-tags"

import { TagRow } from "./tag-row"

export type EditState =
  | { kind: "none" }
  | { kind: "rename"; id: number; draft: string }
  | { kind: "merge"; id: number; targetId: string }

type Confirm =
  | { kind: "delete"; tag: TagReadWithCount }
  | { kind: "merge"; source: TagReadWithCount; target: TagReadWithCount }
  | { kind: "prune"; count: number }
  | null

/** 標籤：改名、合併、刪除，以及清掉沒有物品使用的標籤。標籤本身在物品表單裡建立。 */
export function TagsPanel() {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const readOnly = useReadOnly()
  const scope = useFamilyScope()
  const tags = useTagsWithCounts()
  const rename = useRenameTag()
  const merge = useMergeTag()
  const del = useDeleteTag()
  const prune = usePruneOrphanTags()
  const [edit, setEdit] = useState<EditState>({ kind: "none" })
  const [confirm, setConfirm] = useState<Confirm>(null)
  const returnFocus = useReturnFocus()

  const rows = tags.data ?? []
  const unused = rows.filter((row) => row.item_count === 0).length
  const busy = merge.isPending || del.isPending || prune.isPending

  async function handleRenameSubmit(tag: TagReadWithCount, draft: string) {
    const name = draft.trim()
    if (!name) return
    if (name === tag.name) return setEdit({ kind: "none" })
    try {
      const saved = await rename.mutateAsync({ tagId: tag.id, name })
      toast.success(t("taxonomy.tags.toast.renamed", { name: saved?.name ?? name.toLowerCase() }))
      setEdit({ kind: "none" })
    } catch (error) {
      toast.error(
        isApiError(error) && error.status === 409
          ? t("taxonomy.tags.toast.renameConflict")
          : describe(error, t("taxonomy.tags.toast.renameFailed")),
      )
    }
  }

  async function runConfirmed() {
    if (!confirm) return
    try {
      if (confirm.kind === "delete") {
        await del.mutateAsync({ tagId: confirm.tag.id, force: confirm.tag.item_count > 0 })
        toast.success(t("taxonomy.tags.toast.deleted", { name: confirm.tag.name }))
      } else if (confirm.kind === "merge") {
        const result = await merge.mutateAsync({ sourceId: confirm.source.id, targetId: confirm.target.id })
        toast.success(
          t("taxonomy.tags.toast.merged", {
            count: result.reassigned_item_count,
            target: confirm.target.name,
          }),
        )
        setEdit({ kind: "none" })
      } else {
        const result = await prune.mutateAsync()
        toast.success(t("taxonomy.tags.toast.pruned", { count: result.deleted_count }))
      }
      setConfirm(null)
    } catch (error) {
      const fallback =
        confirm.kind === "delete"
          ? t("taxonomy.tags.toast.deleteFailed")
          : confirm.kind === "merge"
            ? t("taxonomy.tags.toast.mergeFailed")
            : t("taxonomy.tags.toast.pruneFailed")
      toast.error(describe(error, fallback))
    }
  }

  if (tags.isLoading) return <BlockLoading rows={4} />
  if (tags.isError) {
    return <BlockError error={tags.error} onRetry={() => void tags.refetch()} retrying={tags.isFetching} />
  }

  const scopeNote = scope.memberOf
    ? t("taxonomy.scope.memberTags", { username: scope.username })
    : scope.owned
      ? t("taxonomy.scope.ownerTags", { username: scope.username })
      : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="max-w-measure space-y-1 text-sm text-muted-foreground">
          {rows.length > 0 ? (
            <p>
              {t("taxonomy.tags.count", { count: rows.length })}
              {unused > 0 ? t("taxonomy.tags.orphanCount", { count: unused }) : null}
            </p>
          ) : null}
          {scopeNote ? <p>{scopeNote}</p> : null}
          {readOnly ? <p>{t("taxonomy.readOnly")}</p> : null}
        </div>
        {readOnly || unused === 0 ? null : (
          <Button
            type="button"
            variant="outline"
            onClick={(event) => {
              returnFocus.remember(event.currentTarget)
              setConfirm({ kind: "prune", count: unused })
            }}
            disabled={prune.isPending}
          >
            {t("taxonomy.tags.pruneOrphans")}
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="max-w-measure text-sm text-muted-foreground">{t("taxonomy.tags.empty")}</p>
      ) : (
        <ul className="divide-y border-y" aria-label={t("taxonomy.tabs.tags")}>
          {rows.map((tag) => (
            <TagRow
              key={tag.id}
              tag={tag}
              allTags={rows}
              edit={edit}
              readOnly={readOnly}
              onEditChange={setEdit}
              onRenameSubmit={(target, draft) => void handleRenameSubmit(target, draft)}
              onMergeRequest={(source, targetId) => {
                const target = rows.find((row) => row.id === targetId)
                if (!target || target.id === source.id) return
                const active = document.activeElement
                returnFocus.remember(active instanceof HTMLElement ? active : null)
                setConfirm({ kind: "merge", source, target })
              }}
              onDelete={(target) => {
                returnFocus.remember(rowMenuTrigger("tag", target.id))
                setConfirm({ kind: "delete", tag: target })
              }}
              renamePending={rename.isPending}
            />
          ))}
        </ul>
      )}

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={returnFocus.onCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "delete"
                ? t("taxonomy.tags.deleteTitle", { name: confirm.tag.name })
                : confirm?.kind === "merge"
                  ? t("taxonomy.tags.mergeTitle", { source: confirm.source.name, target: confirm.target.name })
                  : confirm?.kind === "prune"
                    ? t("taxonomy.tags.pruneTitle", { count: confirm.count })
                    : null}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "delete"
                ? confirm.tag.item_count > 0
                  ? t("taxonomy.tags.deleteBody", { count: confirm.tag.item_count })
                  : t("taxonomy.tags.deleteUnusedBody")
                : confirm?.kind === "merge"
                  ? t("taxonomy.tags.mergeBody", {
                      source: confirm.source.name,
                      target: confirm.target.name,
                      count: confirm.source.item_count,
                    })
                  : confirm?.kind === "prune"
                    ? t("taxonomy.tags.pruneBody")
                    : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("taxonomy.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(event) => {
                event.preventDefault()
                void runConfirmed()
              }}
            >
              {confirm?.kind === "merge"
                ? t("taxonomy.tags.mergeAction")
                : confirm?.kind === "prune"
                  ? t("taxonomy.tags.pruneAction")
                  : t("taxonomy.tags.deleteAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
