"use client"

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { useParams, useRouter } from "next/navigation"
import { useState } from "react"
import { useTranslations } from "next-intl"

import { ResetChecklist } from "@/components/home/checklists"
import { EditableOnly } from "@/components/common/editable-only"
import { KindBadge } from "@/components/lists/kind-badge"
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useCreateEntry,
  useDeleteEntry,
  useDeleteList,
  useList,
  useReorderEntries,
  useToggleEntry,
} from "@/lib/hooks/use-lists"
import { useReadOnly } from "@/lib/auth/use-readonly"
import type { ListKind } from "@/lib/api/lists"

export default function ListDetailPage() {
  const t = useTranslations()
  const readOnly = useReadOnly()
  const params = useParams()
  const router = useRouter()
  const listId = String(params.id)

  const query = useList(listId)
  const createEntry = useCreateEntry(listId)
  const toggleEntry = useToggleEntry(listId)
  const deleteEntry = useDeleteEntry(listId)
  const deleteList = useDeleteList()
  const reorder = useReorderEntries(listId)

  const [newName, setNewName] = useState("")

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  if (query.isLoading) {
    return (
      <PageFrame width="reading">
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-32 w-full" />
      </PageFrame>
    )
  }
  if (!query.data) {
    return (
      <PageFrame width="reading">
        <PageTitle>{t("lists.title")}</PageTitle>
        <p role="alert">{t("interface.listUnavailable")}</p>
        <Button variant="outline" onClick={() => void query.refetch()}>{t("home.retry")}</Button>
      </PageFrame>
    )
  }

  const list = query.data
  const kind = list.kind as ListKind

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = list.entries.map((e) => e.id)
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from === -1 || to === -1) return
    const next = [...ids]
    const [moved] = next.splice(from, 1)
    if (moved === undefined) return
    next.splice(to, 0, moved)
    reorder.mutate(next)
  }

  const onAdd = () => {
    const name = newName.trim()
    if (!name) return
    createEntry.mutate({ name, is_done: false })
    setNewName("")
  }

  const spent = list.entries
    .filter((e) => e.is_done && e.price !== null)
    .reduce((acc, e) => acc + Number(e.price) * (e.quantity ?? 1), 0)

  return (
    <PageFrame width="reading">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/lists">{t("lists.title")}</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{list.title}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2 break-words">
          <PageTitle>{list.title}</PageTitle>
          <div className="flex flex-wrap items-center gap-2">
            <KindBadge kind={kind} />
            <span className="text-sm text-muted-foreground">
              {t("lists.detail.entryCount", {
                count: list.entry_count,
                done: list.done_count,
              })}
            </span>
          </div>
          {kind === "travel" && list.start_date && list.end_date ? (
            <p className="text-sm text-muted-foreground">
              {t("lists.detail.dateRange", {
                start: list.start_date,
                end: list.end_date,
              })}
            </p>
          ) : null}
          {kind === "shopping" && list.budget !== null ? (
            <div className="text-sm">
              <span className="text-muted-foreground">
                {t("lists.detail.budget", { amount: list.budget })} ·{" "}
                {t("lists.detail.spent", { amount: spent.toFixed(2) })}
              </span>
              {spent > Number(list.budget) ? (
                <span className="ml-2 text-destructive">
                  {t("lists.detail.overBudget", {
                    amount: (spent - Number(list.budget)).toFixed(2),
                  })}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        <EditableOnly>
          <div className="flex flex-wrap gap-2">
          {list.done_count > 0 && <ResetChecklist id={listId} />}
          <ShareDialog listId={listId} />
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm">
                {t("lists.actions.delete")}
              </Button>
            </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("lists.actions.confirmDelete")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("lists.actions.confirmDeleteBody")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("lists.new.cancel")}</AlertDialogCancel>
              <AlertDialogAction
                onClick={async () => {
                  await deleteList.mutateAsync(listId)
                  router.push("/lists")
                }}
              >
                {t("lists.actions.delete")}
              </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          </div>
        </EditableOnly>
      </div>

      <div className="rounded-lg border bg-card">
        {list.entries.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {t("lists.entry.empty")}
          </p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
          >
            <SortableContext
              items={list.entries.map((e) => e.id)}
              strategy={verticalListSortingStrategy}
            >
              <ul>
                {list.entries.map((entry) => (
                  <SortableEntry
                    key={entry.id}
                    entry={entry}
                    readOnly={readOnly}
                    onToggle={(id) => toggleEntry.mutate(id)}
                    onDelete={(id) => deleteEntry.mutate(id)}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        )}

        <EditableOnly>
          <div className="border-t p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onAdd()
            }}
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-2"
          >
            <Input
              aria-label={t("lists.entry.placeholder")}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t("lists.entry.placeholder")}
            />
            <Button type="submit" disabled={!newName.trim() || createEntry.isPending}>
              {t("lists.new.create")}
            </Button>
          </form>
          </div>
        </EditableOnly>
      </div>
    </PageFrame>
  )
}
