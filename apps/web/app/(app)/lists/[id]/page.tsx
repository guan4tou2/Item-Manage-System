"use client"

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { useParams, useRouter } from "next/navigation"
import { useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { BackLink } from "@/components/common/back-link"
import { BlockError, BlockLoading } from "@/components/common/block-state"
import { EditableOnly } from "@/components/common/editable-only"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { showUndoToast } from "@/components/common/undo-toast"
import { ResetChecklist } from "@/components/home/checklists"
import { ShareDialog } from "@/components/lists/share-dialog"
import { SortableEntry } from "@/components/lists/sortable-entry"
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
import { Input } from "@/components/ui/input"
import { isApiError } from "@/lib/api/client"
import type { ListEntry, ListKind } from "@/lib/api/lists"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { formatCurrency } from "@/lib/format/currency"
import { formatDateRange } from "@/lib/format/date"
import {
  useCreateEntry,
  useDeleteEntry,
  useDeleteList,
  useList,
  useReorderEntries,
  useToggleEntry,
} from "@/lib/hooks/use-lists"

export default function ListDetailPage() {
  const t = useTranslations()
  const locale = useLocale()
  const readOnly = useReadOnly()
  const params = useParams()
  const router = useRouter()
  const explain = useApiErrorMessage()
  const listId = String(params.id)
  const query = useList(listId)
  const createEntry = useCreateEntry(listId)
  const toggleEntry = useToggleEntry(listId)
  const deleteEntry = useDeleteEntry(listId)
  const deleteList = useDeleteList()
  const reorder = useReorderEntries(listId)
  const [newName, setNewName] = useState("")
  const [addError, setAddError] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  if (query.isPending) {
    return (
      <PageFrame width="reading">
        <BackLink href="/lists">{t("lists.title")}</BackLink>
        <BlockLoading rows={5} />
      </PageFrame>
    )
  }
  if (!query.data) {
    const missing = isApiError(query.error) && query.error.status === 404
    return (
      <PageFrame width="reading">
        <BackLink href="/lists">{t("lists.title")}</BackLink>
        <BlockError
          error={query.error}
          message={missing ? t("lists.unavailable") : undefined}
          onRetry={missing ? undefined : () => void query.refetch()}
        />
      </PageFrame>
    )
  }

  const list = query.data
  const kind = list.kind as ListKind
  const ids = list.entries.map((entry) => entry.id)
  const failed = (error: unknown) => toast.error(explain(error, t("lists.entry.failed")))

  const moveTo = (from: number, to: number) => {
    if (from === -1 || to < 0 || to >= ids.length || from === to) return
    const next = [...ids]
    const [moved] = next.splice(from, 1)
    if (moved === undefined) return
    next.splice(to, 0, moved)
    reorder.mutate(next, { onError: failed })
  }
  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    moveTo(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
  }

  const onAdd = () => {
    const name = newName.trim()
    if (!name || createEntry.isPending) return
    setAddError(null)
    createEntry.mutate({ name, is_done: false }, {
      onSuccess: () => {
        setNewName("")
        nameInput.current?.focus()
      },
      // 留著打好的名稱，修正後可以直接再送
      onError: (error) => setAddError(explain(error, t("lists.entry.failed"))),
    })
  }

  // 刪除可以復原：把同樣內容放回原來的位置
  const onDelete = (entry: ListEntry) => {
    const position = ids.indexOf(entry.id)
    deleteEntry.mutate(entry.id, {
      onSuccess: () => showUndoToast(t("lists.entry.deleted", { name: entry.name }), {
        undoLabel: t("state.undo"),
        onUndo: () => createEntry.mutateAsync({
          name: entry.name, quantity: entry.quantity, note: entry.note, price: entry.price,
          link: entry.link, is_done: entry.is_done, position,
        }).then(() => undefined, () => { toast.error(t("lists.entry.restoreFailed")) }),
      }),
      onError: failed,
    })
  }

  const spent = list.entries
    .filter((entry) => entry.is_done && entry.price !== null)
    .reduce((sum, entry) => sum + Number(entry.price) * (entry.quantity ?? 1), 0)
  const money = (value: string | number) => formatCurrency(value, "TWD", locale)
  const summary = [
    t(`lists.kind.${kind}`),
    t("lists.detail.progress", { done: list.done_count, count: list.entry_count }),
    list.start_date || list.end_date ? formatDateRange(list.start_date, list.end_date, locale) : null,
    list.budget !== null ? t("lists.detail.budget", { amount: money(list.budget) }) : null,
    list.budget !== null ? t("lists.detail.spent", { amount: money(spent) }) : null,
  ].filter(Boolean)

  return (
    <PageFrame width="reading">
      <div>
        <BackLink href="/lists">{t("lists.title")}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1 break-words">
            <PageTitle>{list.title}</PageTitle>
            <p className="text-sm text-muted-foreground tabular-nums">
              {summary.join(" · ")}
              {list.budget !== null && spent > Number(list.budget) ? (
                <span className="ml-2 text-destructive">
                  {t("lists.detail.overBudget", { amount: money(spent - Number(list.budget)) })}
                </span>
              ) : null}
            </p>
            {list.description ? <p className="max-w-measure whitespace-pre-wrap text-sm">{list.description}</p> : null}
          </div>
          <EditableOnly>
            <div className="flex flex-wrap gap-2">
              {list.done_count > 0 ? <ResetChecklist id={listId} /> : null}
              <ShareDialog listId={listId} />
            </div>
          </EditableOnly>
        </div>
      </div>

      <EditableOnly>
        <form method="post"
          className="space-y-1"
          onSubmit={(event) => {
            event.preventDefault()
            onAdd()
          }}
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <Input
              ref={nameInput}
              className="h-11"
              maxLength={200}
              enterKeyHint="done"
              aria-label={t("lists.entry.addLabel")}
              aria-invalid={addError ? true : undefined}
              value={newName}
              onChange={(event) => {
                setNewName(event.target.value)
                setAddError(null)
              }}
              placeholder={t("lists.entry.placeholder")}
            />
            <Button type="submit" disabled={!newName.trim() || createEntry.isPending}>
              {t("lists.entry.add")}
            </Button>
          </div>
          {addError ? <p role="alert" className="text-sm text-destructive">{addError}</p> : null}
        </form>
      </EditableOnly>

      {list.entries.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {t(readOnly ? "lists.entry.emptyReadOnly" : "lists.entry.empty")}
        </p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ul className="divide-y overflow-hidden rounded-lg border bg-card">
              {list.entries.map((entry, index) => (
                <SortableEntry
                  key={entry.id}
                  entry={entry}
                  readOnly={readOnly}
                  onToggle={(id) => toggleEntry.mutate(id, { onError: failed })}
                  onDelete={() => onDelete(entry)}
                  onMove={(id, direction) => moveTo(ids.indexOf(id), ids.indexOf(id) + direction)}
                  canMoveUp={index > 0}
                  canMoveDown={index < list.entries.length - 1}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      <EditableOnly>
        <div>
          <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleteOpen(true)}>
            {t("lists.actions.delete")}
          </Button>
        </div>
        <AlertDialog open={deleteOpen} onOpenChange={(open) => { if (!deleteList.isPending) setDeleteOpen(open) }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("lists.actions.confirmDelete", { name: list.title })}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("lists.actions.confirmDeleteBody", { count: list.entry_count })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteList.isError ? (
              <p role="alert" className="text-sm text-destructive">{explain(deleteList.error, t("lists.entry.failed"))}</p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteList.isPending}>{t("lists.new.cancel")}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={deleteList.isPending}
                onClick={(event) => {
                  event.preventDefault()
                  deleteList.mutate(listId, { onSuccess: () => router.push("/lists") })
                }}
              >
                {t("lists.actions.delete")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </EditableOnly>
    </PageFrame>
  )
}
