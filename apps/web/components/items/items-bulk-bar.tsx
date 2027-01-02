"use client"

import { MoreHorizontal, X } from "lucide-react"
import type { Route } from "next"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useId, useState } from "react"
import { toast } from "sonner"

import { showUndoToast } from "@/components/common/undo-toast"
import { useLiftToasts } from "./use-lift-toasts"
import { SharePreviewDialog, type SharePreviewRequest } from "@/components/items/share-preview-dialog"
import { LocationSelect } from "@/components/locations/location-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { restoreItem } from "@/lib/api/items"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useGroups } from "@/lib/hooks/use-groups"
import { useBulkDeleteItems, useBulkUpdateItems } from "@/lib/hooks/use-items"
import { useLocations } from "@/lib/hooks/use-locations"
import { useQueryClient } from "@tanstack/react-query"

type TagMode = "replace" | "append"
type Task = "move" | "tags" | "share" | null

export function parseTagNames(value: string): string[] {
  const seen = new Set<string>()
  // 半形與全形的逗號、頓號、分號都能分隔
  for (const part of value.split(/[,;\n，、；]/)) {
    const tag = part.trim().toLowerCase()
    if (tag) seen.add(tag)
  }
  return Array.from(seen)
}

function labelsHref(itemIds: string[]): Route {
  const params = new URLSearchParams()
  for (const id of itemIds) params.append("ids", id)
  return `/items/labels?${params.toString()}` as Route
}

/**
 * 已選取物品的批次工具列：固定在畫面下緣（手機在底欄上方）。
 * 列上只有動作名稱；移動、標籤、共用各自開一個小對話框，刪除直接移到垃圾桶並可復原。
 */
export function ItemsBulkBar({ selectedIds, onDone, onClear }: {
  selectedIds: string[]
  /** 動作完成後清掉選取。 */
  onDone: () => void
  onClear: () => void
}) {
  const t = useTranslations()
  // 工具列貼在底欄上方，toast 要再往上，才不會蓋住「移動」「標籤」這些按鈕
  useLiftToasts(true, "calc(11.5rem + env(safe-area-inset-bottom))", "5rem")
  const id = useId()
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const describe = useApiErrorMessage()
  const groups = useGroups()
  const locations = useLocations()
  const bulkUpdate = useBulkUpdateItems()
  const bulkDelete = useBulkDeleteItems()
  const [task, setTask] = useState<Task>(null)
  const [tags, setTags] = useState("")
  const [tagMode, setTagMode] = useState<TagMode>("append")
  const [locationId, setLocationId] = useState<number | null>(null)
  const [household, setHousehold] = useState("")
  const [hideCost, setHideCost] = useState(false)
  const [hideNotes, setHideNotes] = useState(false)
  const [sharePreview, setSharePreview] = useState<SharePreviewRequest | null>(null)
  const [formError, setFormError] = useState("")
  const writableGroups = groups.data?.filter((group) => group.my_role !== "viewer") ?? []
  const count = selectedIds.length
  const pending = bulkUpdate.isPending || bulkDelete.isPending

  const close = () => {
    setTask(null)
    setFormError("")
  }
  const finish = (message: string) => {
    toast.success(message)
    close()
    setTags("")
    setLocationId(null)
    setHousehold("")
    setHideCost(false)
    setHideNotes(false)
    // 選取留著：加完標籤接著移動位置，不必再選一次（RO-19）。只有移到垃圾桶才清掉
  }
  const fail = (error: unknown) => setFormError(describe(error, t("items.bulk.actionFailed")))

  const applyTags = async () => {
    const tagNames = parseTagNames(tags)
    if (tagNames.length === 0) {
      setFormError(t("items.bulk.tagsRequired"))
      return
    }
    try {
      await bulkUpdate.mutateAsync({ item_ids: selectedIds, tag_names: tagNames, tag_mode: tagMode })
      finish(t("items.bulk.tagsApplied", { count }))
    } catch (error) {
      fail(error)
    }
  }

  const moveLocation = async () => {
    if (locationId == null) {
      setFormError(t("items.bulk.locationRequired"))
      return
    }
    try {
      await bulkUpdate.mutateAsync({ item_ids: selectedIds, location_id: locationId, tag_mode: "replace" })
      finish(t("items.bulk.locationMoved", { count }))
    } catch (error) {
      fail(error)
    }
  }

  const applyScope = async () => {
    if (!household) {
      setFormError(t("items.bulk.scopeRequired"))
      return
    }
    if (household !== "private") {
      setSharePreview({
        household_id: household, item_ids: selectedIds,
        ...(hideCost && { hide_cost: true }),
        ...(hideNotes && { hide_notes: true }),
      })
      setTask(null)
      return
    }
    try {
      await bulkUpdate.mutateAsync({ item_ids: selectedIds, household_id: null })
      finish(t("familyPlus.bulkSaved"))
    } catch (error) {
      fail(error)
    }
  }

  const moveToTrash = async () => {
    const ids = [...selectedIds]
    try {
      await bulkDelete.mutateAsync({ item_ids: ids })
    } catch (error) {
      toast.error(describe(error, t("items.bulk.actionFailed")))
      return
    }
    onDone()
    showUndoToast(t("items.bulk.deleted", { count: ids.length }), {
      undoLabel: t("state.undo"),
      onUndo: async () => {
        const results = await Promise.allSettled(ids.map((itemId) => restoreItem(itemId, token)))
        const failed = results.filter((result) => result.status === "rejected").length
        await queryClient.invalidateQueries({ queryKey: ["items"] })
        void queryClient.invalidateQueries({ queryKey: ["stats"] })
        if (failed > 0) toast.error(t("items.bulk.restorePartial", { restored: ids.length - failed, failed }))
        else toast.success(t("items.bulk.restored", { count: ids.length }))
      },
    })
  }

  return (
    <>
      <div
        role="region"
        aria-label={t("items.bulk.selectedCount", { count })}
        aria-busy={pending}
        className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-input bg-card px-3 py-2 lg:bottom-3"
      >
        <p className="text-sm font-medium tabular-nums">{t("items.bulk.selectedCount", { count })}</p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setTask("move")}>
            {t("items.bulk.move")}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setTask("tags")}>
            {t("items.bulk.tagsLabel")}
          </Button>
          <Button type="button" variant="outline" size="sm" className="hidden md:inline-flex" disabled={pending} onClick={() => setTask("share")}>
            {t("familyPlus.bulkScope")}
          </Button>
          <Button asChild variant="outline" size="sm" className="hidden md:inline-flex">
            <Link href={labelsHref(selectedIds)}>{t("items.bulk.printLabels")}</Link>
          </Button>
          <Button type="button" variant="outline" size="sm" className="hidden md:inline-flex" disabled={pending} onClick={() => void moveToTrash()}>
            {t("items.bulk.deleteSelected")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="md:hidden" aria-label={t("items.bulk.more")} disabled={pending}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem className="min-h-11" onSelect={() => setTask("share")}>{t("familyPlus.bulkScope")}</DropdownMenuItem>
              <DropdownMenuItem className="min-h-11" asChild>
                <Link href={labelsHref(selectedIds)}>{t("items.bulk.printLabels")}</Link>
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11" onSelect={() => void moveToTrash()}>{t("items.bulk.deleteSelected")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" variant="ghost" size="icon" aria-label={t("items.bulk.clear")} disabled={pending} onClick={onClear}>
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>

      <Dialog open={task === "move"} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-md">
          <form method="post" className="space-y-4" onSubmit={(event) => { event.preventDefault(); void moveLocation() }}>
            <DialogHeader>
              <DialogTitle>{t("items.bulk.moveTitle", { count })}</DialogTitle>
            </DialogHeader>
            <div className="space-y-1" role="group" aria-labelledby={`${id}-move`}>
              <p id={`${id}-move`} className="text-sm font-medium">{t("items.bulk.moveTo")}</p>
              <LocationSelect
                value={locationId}
                onChange={(next) => { setLocationId(next); setFormError("") }}
                nodes={locations.data ?? []}
                allowNone={false}
                label={t("items.bulk.moveTo")}
                testId="bulk-location-select"
              />
            </div>
            {formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>{t("items.form.cancel")}</Button>
              <Button type="submit" disabled={pending}>{t("items.bulk.moveConfirm")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={task === "tags"} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-md">
          <form method="post" className="space-y-4" onSubmit={(event) => { event.preventDefault(); void applyTags() }}>
            <DialogHeader>
              <DialogTitle>{t("items.bulk.tagsTitle", { count })}</DialogTitle>
            </DialogHeader>
            <div className="space-y-1">
              <Label htmlFor={`${id}-tags`}>{t("items.bulk.tagsLabel")}</Label>
              <Input
                id={`${id}-tags`}
                value={tags}
                onChange={(event) => { setTags(event.target.value); setFormError("") }}
                aria-describedby={`${id}-tags-hint`}
                aria-invalid={formError ? true : undefined}
                disabled={pending}
              />
              <p id={`${id}-tags-hint`} className="text-xs text-muted-foreground">{t("items.bulk.tagsFormat")}</p>
            </div>
            <RadioGroup
              value={tagMode}
              onValueChange={(value) => setTagMode(value as TagMode)}
              aria-label={t("items.bulk.tagModeLabel")}
              className="gap-0"
            >
              {(["append", "replace"] as const).map((mode) => (
                <label key={mode} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                  <RadioGroupItem value={mode} />
                  {t(mode === "append" ? "items.bulk.appendTags" : "items.bulk.replaceTags")}
                </label>
              ))}
            </RadioGroup>
            {formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>{t("items.form.cancel")}</Button>
              <Button type="submit" disabled={pending}>{t("items.bulk.applyTags")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={task === "share"} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-md">
          <form method="post" className="space-y-4" onSubmit={(event) => { event.preventDefault(); void applyScope() }}>
            <DialogHeader>
              <DialogTitle>{t("items.bulk.shareTitle", { count })}</DialogTitle>
            </DialogHeader>
            <div className="space-y-1">
              <Label htmlFor={`${id}-share`}>{t("familyPlus.bulkScope")}</Label>
              <select
                id={`${id}-share`}
                className="block min-h-11 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm"
                value={household}
                disabled={pending}
                onChange={(event) => { setHousehold(event.target.value); setFormError("") }}
              >
                <option value="">{t("familyPlus.chooseScope")}</option>
                <option value="private">{t("household.private")}</option>
                {writableGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </div>
            {household && household !== "private" ? (
              <div>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <Checkbox checked={hideCost} onCheckedChange={(value) => setHideCost(value === true)} />
                  {t("familyPlus.hideCost")}
                </label>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <Checkbox checked={hideNotes} onCheckedChange={(value) => setHideNotes(value === true)} />
                  {t("familyPlus.hideNotes")}
                </label>
              </div>
            ) : null}
            {formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>{t("items.form.cancel")}</Button>
              <Button type="submit" disabled={pending}>
                {t(household && household !== "private" ? "sharePreview.open" : "familyPlus.applyScope")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <SharePreviewDialog
        request={sharePreview} onClose={() => setSharePreview(null)} submitting={bulkUpdate.isPending}
        onConfirm={async (preview) => {
          if (!sharePreview?.item_ids) return
          const versions = Object.fromEntries(preview.items.flatMap((item) =>
            item.id && item.updated_at ? [[item.id, item.updated_at]] : [],
          ))
          await bulkUpdate.mutateAsync({
            item_ids: sharePreview.item_ids, household_id: sharePreview.household_id, versions,
            ...(sharePreview.hide_cost != null && { hide_cost: sharePreview.hide_cost }),
            ...(sharePreview.hide_notes != null && { hide_notes: sharePreview.hide_notes }),
          })
          setSharePreview(null)
          finish(t("familyPlus.bulkSaved"))
        }}
      />
    </>
  )
}
