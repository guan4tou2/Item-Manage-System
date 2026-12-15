"use client"

import { CircleAlert, Loader2, MapPin, Printer, Tags, Trash2, X } from "lucide-react"
import type { Route } from "next"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { DuplicateReview } from "@/components/items/duplicate-review"
import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"

import { PendingItems } from "@/components/offline/pending-items"
import { PageHeading } from "@/components/common/page-frame"
import { EditableOnly } from "@/components/common/editable-only"
import { AiAskPanel } from "@/components/items/ai-ask-panel"
import { AiSearchBar } from "@/components/items/ai-search-bar"
import { ItemsFilterPanel } from "@/components/items/items-filter-panel"
import { SharePreviewDialog, type SharePreviewRequest } from "@/components/items/share-preview-dialog"
import { ItemsTable } from "@/components/items/items-table"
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
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import type { ItemFilters, ItemRead } from "@/lib/api/items"
import type { SearchResponse } from "@/lib/api/ai-search"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useGroups } from "@/lib/hooks/use-groups"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useConsumeFefo } from "@/lib/hooks/use-batches"
import { useBulkDeleteItems, useBulkUpdateItems, useItems } from "@/lib/hooks/use-items"
import { useLocations } from "@/lib/hooks/use-locations"
import { filtersFromSearchParams, filtersToSearchParams, hasStructuredFilters } from "@/lib/items/filters"

type TagMode = "replace" | "append"

function parseTagNames(value: string): string[] {
  const seen = new Set<string>()
  for (const part of value.split(/[,;\n]/)) {
    const tag = part.trim().toLowerCase()
    if (tag) seen.add(tag)
  }
  return Array.from(seen)
}

function formatLocation(location: { path: string }) {
  return location.path
}

function labelsHref(itemIds: string[]): Route {
  const params = new URLSearchParams()
  for (const id of itemIds) params.append("ids", id)
  return `/items/labels?${params.toString()}` as Route
}

export function ItemsListClient() {
  const t = useTranslations()
  const readOnly = useReadOnly()
  const currentUserId = useAuthStore((state) => state.user?.id)
  const groups = useGroups()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const filters = useMemo<ItemFilters>(
    () => filtersFromSearchParams(new URLSearchParams(params.toString())),
    [params],
  )

  const rememberedKey='ims-filter:'+currentUserId
  const [remembered,setRemembered]=useState('')
  const encoded=filtersToSearchParams(filters).toString()
  useEffect(()=>{
    if(!currentUserId)return
    try{
      const saved=sessionStorage.getItem(rememberedKey)??''
      setRemembered(saved)
      if(saved&&!params.toString())router.replace(`/items?${saved}`,{scroll:false})
    }catch{/* Storage unavailable; URL filters still work. */}
  },[rememberedKey,currentUserId,params,router])
  const remember=useCallback((value:string)=>{
    try{
      if(value)sessionStorage.setItem(rememberedKey,value)
      else sessionStorage.removeItem(rememberedKey)
      setRemembered(value)
      if(value)toast.success(t('living.filterSaved'))
    }catch{toast.error(t('living.failed'))}
  },[rememberedKey,t])
  const selectedScope = filters.householdId ?? filters.ownerScope ?? "visible"
  const changeScope = (scope: string) => {
    setAiResult(null)
    setSelectedIds([])
    const householdId = groups.data?.find((group) => group.id === scope)?.id
    const ownerScope = householdId ? "household" : scope as ItemFilters["ownerScope"]
    writeFilters({ ...filters, householdId, ownerScope, page: 1 })
  }

  const [searchInput, setSearchInput] = useState(filters.q ?? "")
  const [aiMode, setAiMode] = useState(false)
  const [scopedAiResult, setAiResult] = useState<{ scope: string; result: SearchResponse } | null>(null)
  const aiResult = scopedAiResult?.scope === selectedScope ? scopedAiResult.result : null
  useEffect(() => setSearchInput(filters.q ?? ""), [filters.q])

  const writeFilters = useCallback(
    (next: ItemFilters) => {
      const qs = filtersToSearchParams(next).toString()
      if(!qs&&remembered)remember('')
      const href = (qs ? `${pathname}?${qs}` : pathname) as Route
      router.replace(href, { scroll: false })
    },
    [router, pathname, remembered,remember],
  )

  useEffect(() => {
    const h = setTimeout(() => {
      if (searchInput !== (filters.q ?? "")) {
        writeFilters({ ...filters, q: searchInput || undefined, page: 1 })
      }
    }, 300)
    return () => clearTimeout(h)
  }, [searchInput, filters, writeFilters])

  const { data, isError, isFetching, isLoading, refetch } = useItems(filters)
  const locations = useLocations()
  const bulkUpdate = useBulkUpdateItems()
  const bulkDelete = useBulkDeleteItems()
  const consume = useConsumeFefo()
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [announce, setAnnounce] = useState("")
  const [bulkTags, setBulkTags] = useState("")
  const [tagMode, setTagMode] = useState<TagMode>("replace")
  const [targetLocationId, setTargetLocationId] = useState("")
  const [targetHousehold, setTargetHousehold] = useState("")
  const [sharePreview, setSharePreview] = useState<SharePreviewRequest | null>(null)
  const [bulkHideCost, setBulkHideCost] = useState(false)
  const [bulkHideNotes, setBulkHideNotes] = useState(false)
  const writableGroups = groups.data?.filter((group) => group.my_role !== "viewer") ?? []

  useEffect(() => {
    if (!data) return
    const visibleIds = new Set(data.items.map((item) => item.id))
    setSelectedIds((ids) => ids.filter((id) => visibleIds.has(id)))
  }, [data])

  const selectedCount = selectedIds.length
  const bulkPending = bulkUpdate.isPending || bulkDelete.isPending
  const expiryView = filters.expiry !== undefined || filters.sort === "expiry_asc"
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.per_page)) : 1

  const applyExpiryFilter = (value: "expired" | "expiring_soon" | undefined) => {
    writeFilters({
      ...filters,
      expiry: value,
      sort: value ? "expiry_asc" : undefined,
      page: 1,
    })
  }

  const consumeOne = (item: ItemRead) => {
    consume.mutate(
      { itemId: item.id, quantity: 1 },
      {
        onSuccess: () => {
          // 清零回饋（§5.5）：toast ＋ aria-live
          if (item.quantity <= 1) {
            const message = t("items.list.cleared", { name: item.name })
            toast.success(message)
            setAnnounce(message)
          } else {
            setAnnounce(t("items.list.consumedOne", { name: item.name }))
          }
        },
        onError: () => toast.error(t("items.batches.consumeFailed")),
      },
    )
  }

  const resetSelection = () => {
    setSelectedIds([])
    setBulkTags("")
    setTargetLocationId("")
    setTargetHousehold("")
    setBulkHideCost(false)
    setBulkHideNotes(false)
  }

  const applyTags = async () => {
    const tagNames = parseTagNames(bulkTags)
    if (selectedIds.length === 0 || tagNames.length === 0) return
    try {
      await bulkUpdate.mutateAsync({
        item_ids: selectedIds,
        tag_names: tagNames,
        tag_mode: tagMode,
      })
      toast.success(t("items.bulk.tagsApplied", { count: selectedIds.length }))
      resetSelection()
    } catch {
      toast.error(t("items.bulk.actionFailed"))
    }
  }

  const moveLocation = async () => {
    if (selectedIds.length === 0 || !targetLocationId) return
    try {
      await bulkUpdate.mutateAsync({
        item_ids: selectedIds,
        location_id: Number(targetLocationId),
        tag_mode: "replace",
      })
      toast.success(t("items.bulk.locationMoved", { count: selectedIds.length }))
      resetSelection()
    } catch {
      toast.error(t("items.bulk.actionFailed"))
    }
  }

  const shareSelected = async () => {
    if (!targetHousehold || selectedIds.length === 0) return
    if (targetHousehold !== "private") {
      setSharePreview({
        household_id: targetHousehold, item_ids: selectedIds,
        ...(bulkHideCost && { hide_cost: true }),
        ...(bulkHideNotes && { hide_notes: true }),
      })
      return
    }
    try {
      await bulkUpdate.mutateAsync({ item_ids: selectedIds, household_id: null })
      toast.success(t("familyPlus.bulkSaved"))
      resetSelection()
    } catch {
      toast.error(t("household.failed"))
    }
  }

  const deleteSelected = async () => {
    if (selectedIds.length === 0) return
    try {
      await bulkDelete.mutateAsync({ item_ids: selectedIds })
      toast.success(t("items.bulk.deleted", { count: selectedIds.length }))
      resetSelection()
    } catch {
      toast.error(t("items.bulk.actionFailed"))
    }
  }

  return (
    <>
    <PageHeading title={t("nav.items")}>
      <EditableOnly>
        <Button asChild variant="outline">
          <Link href="/items/trash">{t("items.trash.title")}</Link>
        </Button>
        <Button asChild>
          <Link href="/items/new">{t("items.list.new")}</Link>
        </Button>
      </EditableOnly>
    </PageHeading>
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-6">
      <aside className="min-w-0 space-y-2">
        <ItemsFilterPanel filters={filters} onChange={writeFilters} />
        {(encoded||remembered)&&<div className="flex flex-wrap gap-1">
          {encoded&&encoded!==remembered&&<Button variant="outline" onClick={()=>remember(encoded)}>{t("living.keepFilters")}</Button>}
          {!!remembered&&<Button variant="ghost" onClick={()=>remember("")}>{t("living.forgetFilters")}</Button>}
        </div>}
      </aside>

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
          toast.success(t("familyPlus.bulkSaved"))
          resetSelection()
        }}
      />

      <section className="min-w-0 space-y-3">
        <PendingItems />
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="item-list-scope">{t("household.scope")}</Label>
          <Select value={selectedScope} onValueChange={changeScope}>
            <SelectTrigger id="item-list-scope" className="min-h-11 min-w-0 max-w-full w-auto"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="visible">{t("household.all")}</SelectItem>
              <SelectItem value="private">{t("household.private")}</SelectItem>
              <SelectItem value="household">{t("household.family")}</SelectItem>
              {selectedScope === "mine" && <SelectItem value="mine">{t("household.mine")}</SelectItem>}
              {filters.householdId && !groups.data?.some((group) => group.id === filters.householdId) ? (
                <SelectItem value={filters.householdId} disabled>{t("household.family")}</SelectItem>
              ) : null}
              {groups.data?.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            className="min-w-0 flex-1 basis-40"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t("items.list.searchPlaceholder")}
            aria-label={t("items.list.searchPlaceholder")}
          />
          <Button
            type="button"
            variant={aiMode ? "secondary" : "outline"}
            aria-pressed={aiMode}
            onClick={() => {
              setAiMode((prev) => !prev)
              if (aiMode) setAiResult(null)
            }}
          >
            {t("ai.search.toggle")}
          </Button>

        </div>

        {!readOnly && <DuplicateReview />}

        {aiMode ? <AiSearchBar
          key={selectedScope}
          onResults={(result) => setAiResult(result ? { scope: selectedScope, result } : null)}
          ownerScope={filters.ownerScope}
          householdId={filters.householdId}
        /> : null}

        {aiMode && aiResult !== null && aiResult.total > 0 ? (
          <AiAskPanel itemIds={aiResult.items.map((item) => item.id)} />
        ) : null}

        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label={t("items.list.expiryFilterLabel")}
        >
          <Button
            type="button"
            size="sm"
            variant={filters.expiry === undefined ? "secondary" : "outline"}
            aria-pressed={filters.expiry === undefined}
            onClick={() => applyExpiryFilter(undefined)}
          >
            {t("items.list.expiryAll")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={filters.expiry === "expired" ? "secondary" : "outline"}
            aria-pressed={filters.expiry === "expired"}
            onClick={() => applyExpiryFilter("expired")}
          >
            {t("items.list.expiryExpired")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={filters.expiry === "expiring_soon" ? "secondary" : "outline"}
            aria-pressed={filters.expiry === "expiring_soon"}
            onClick={() => applyExpiryFilter("expiring_soon")}
          >
            {t("items.list.expirySoon")}
          </Button>
        </div>

        <p aria-live="polite" data-testid="items-list-announce" className="sr-only">
          {announce}
        </p>

        {isError ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-sm border p-3">
            <p role="alert" className="flex flex-1 items-center gap-2 text-sm">
              <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
              {data?.items.length ? t("items.list.refreshFailed") : t("items.list.loadFailed")}
            </p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={isFetching}
              onClick={() => void refetch()}
            >
              {t("items.list.retry")}
            </Button>
          </div>
        ) : null}

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : !data || (isError && data.items.length === 0) ? null : data.page > totalPages ? (
          <div className="rounded-sm border p-6 text-center text-muted-foreground">
            <p>{t("items.list.pageUnavailable")}</p>
            <Button
              type="button"
              variant="link"
              className="min-h-11"
              onClick={() => writeFilters({ ...filters, page: totalPages })}
            >
              {t("items.list.returnToPage", { page: totalPages })}
            </Button>
          </div>
        ) : data.items.length === 0 ? (
          <div className="rounded-sm border p-6 text-center text-muted-foreground">
            {data && data.total === 0 && !filters.q && !hasStructuredFilters(filters) ? (
              <>
                <p>{t("items.list.empty")}</p>
                <EditableOnly>
                  <Button asChild variant="link">
                    <Link href="/items/new">{t("items.list.emptyCta")}</Link>
                  </Button>
                </EditableOnly>
              </>
            ) : (
              <>
                <p>{t("items.list.noResults")}</p>
                {filters.q ? (
                  <Button
                    type="button"
                    variant="link"
                    className="min-h-11"
                    onClick={() => {
                      setAiResult(null)
                      writeFilters({})
                    }}
                  >
                    {t("items.list.clearSearchAndFilters")}
                  </Button>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <>
            {selectedCount > 0 ? (
              <div
                aria-busy={bulkPending}
                className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-3 z-20 rounded-md border bg-background/95 p-3 shadow-lg shadow-black/5 backdrop-blur-sm supports-[backdrop-filter]:bg-background/85"
              >
                <div className="grid gap-3 xl:grid-cols-[auto_minmax(18rem,1fr)_minmax(14rem,18rem)_auto] xl:items-end">
                  <div className="flex items-center justify-between gap-3 xl:block">
                    <div>
                      <p className="text-sm font-medium">
                        {t("items.bulk.selectedCount", { count: selectedCount })}
                      </p>
                      <p className="text-xs text-muted-foreground">{t("items.bulk.selectionHint")}</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={resetSelection}
                      disabled={bulkPending}
                    >
                      <X className="h-4 w-4" />
                      {t("items.bulk.clear")}
                    </Button>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                    <div className="space-y-1">
                      <Label htmlFor="bulk-tags" className="text-xs text-muted-foreground">
                        {t("items.bulk.tagsLabel")}
                      </Label>
                      <Input
                        id="bulk-tags"
                        value={bulkTags}
                        onChange={(event) => setBulkTags(event.target.value)}
                        placeholder={t("items.bulk.tagsPlaceholder")}
                        aria-label={t("items.bulk.tagsLabel")}
                        className="h-9"
                        disabled={bulkPending}
                      />
                    </div>
                    <div className="flex items-end gap-1">
                      <Button
                        type="button"
                        variant={tagMode === "replace" ? "secondary" : "outline"}
                        size="sm"
                        aria-pressed={tagMode === "replace"}
                        onClick={() => setTagMode("replace")}
                        disabled={bulkPending}
                      >
                        {t("items.bulk.replaceTags")}
                      </Button>
                      <Button
                        type="button"
                        variant={tagMode === "append" ? "secondary" : "outline"}
                        size="sm"
                        aria-pressed={tagMode === "append"}
                        onClick={() => setTagMode("append")}
                        disabled={bulkPending}
                      >
                        {t("items.bulk.appendTags")}
                      </Button>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="self-end"
                      onClick={() => void applyTags()}
                      disabled={bulkPending || parseTagNames(bulkTags).length === 0}
                    >
                      {bulkUpdate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Tags className="h-4 w-4" />}
                      {t("items.bulk.applyTags")}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-40 space-y-1">
                      <Label htmlFor="bulk-share">{t("familyPlus.bulkScope")}</Label>
                      <select id="bulk-share" className="block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={targetHousehold} disabled={bulkPending} onChange={(event) => setTargetHousehold(event.target.value)}>
                        <option value="">{t("familyPlus.chooseScope")}</option>
                        <option value="private">{t("household.private")}</option>
                        {writableGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                      </select>
                    </div>
                    {targetHousehold && targetHousehold !== "private" ? (
                      <div className="flex flex-wrap gap-2">
                        <Label className="inline-flex min-h-11 items-center gap-2">
                          <input type="checkbox" checked={bulkHideCost} onChange={(event) => setBulkHideCost(event.target.checked)} />
                          {t("familyPlus.hideCost")}
                        </Label>
                        <Label className="inline-flex min-h-11 items-center gap-2">
                          <input type="checkbox" checked={bulkHideNotes} onChange={(event) => setBulkHideNotes(event.target.checked)} />
                          {t("familyPlus.hideNotes")}
                        </Label>
                      </div>
                    ) : null}
                    <Button type="button" variant="outline" disabled={bulkPending || !targetHousehold}
                      onClick={() => void shareSelected()}>{t(targetHousehold === "private" ? "familyPlus.applyScope" : "sharePreview.open")}</Button>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <div className="space-y-1">
                      <Label htmlFor="bulk-location" className="text-xs text-muted-foreground">
                        {t("items.bulk.moveTo")}
                      </Label>
                      <select
                        id="bulk-location"
                        value={targetLocationId}
                        onChange={(event) => setTargetLocationId(event.target.value)}
                        aria-label={t("items.bulk.moveTo")}
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm ring-offset-background focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={bulkPending}
                      >
                        <option value="">{t("items.bulk.selectLocation")}</option>
                        {(locations.data ?? []).map((location) => (
                          <option key={location.id} value={location.id}>
                            {formatLocation(location)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="self-end"
                      onClick={() => void moveLocation()}
                      disabled={bulkPending || !targetLocationId}
                    >
                      <MapPin className="h-4 w-4" />
                      {t("items.bulk.move")}
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-2 xl:justify-end">
                    <Button asChild variant="outline" size="sm">
                      <Link href={labelsHref(selectedIds)}>
                        <Printer className="h-4 w-4" />
                        {t("items.bulk.printLabels")}
                      </Link>
                    </Button>

                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button type="button" variant="destructive" size="sm" disabled={bulkPending}>
                          <Trash2 className="h-4 w-4" />
                          {t("items.bulk.deleteSelected")}
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>{t("items.bulk.confirmDeleteTitle")}</AlertDialogTitle>
                          <AlertDialogDescription>
                            {t("items.bulk.confirmDeleteBody", { count: selectedCount })}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel disabled={bulkPending}>
                            {t("items.form.cancel")}
                          </AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            disabled={bulkPending}
                            onClick={() => void deleteSelected()}
                          >
                            {bulkDelete.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                            {t("items.bulk.confirmDelete", { count: selectedCount })}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </div>
              </div>
            ) : null}

            <ItemsTable
              items={data.items}
              selectedIds={readOnly ? undefined : selectedIds}
              onSelectionChange={readOnly ? undefined : setSelectedIds}
              getRowDisabled={(row) => currentUserId != null && row.owner_id !== currentUserId}
              expiryMode={expiryView}
              onConsumeOne={readOnly ? undefined : consumeOne}
              canConsume={(row) => row.owner_id === currentUserId || Boolean(groups.data?.some(
                (group) => group.id === row.household_id && group.my_role !== "viewer",
              ))}
            />
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>{t("items.list.page", {
                page: data.page,
                total: totalPages,
              })}</span>
              <div className="flex gap-2">
                <Button
                  variant="outline" size="sm"
                  aria-label={t("items.list.previousPage")}
                  disabled={data.page <= 1}
                  onClick={() => writeFilters({ ...filters, page: Math.max(1, (filters.page ?? 1) - 1) })}
                >
                  ←
                </Button>
                <Button
                  variant="outline" size="sm"
                  aria-label={t("items.list.nextPage")}
                  disabled={data.page * data.per_page >= data.total}
                  onClick={() => writeFilters({ ...filters, page: (filters.page ?? 1) + 1 })}
                >
                  →
                </Button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
    </>
  )
}
