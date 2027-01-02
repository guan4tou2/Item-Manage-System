"use client"

import { useQueryClient } from "@tanstack/react-query"
import { MoreHorizontal, SlidersHorizontal } from "lucide-react"
import type { Route } from "next"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useId, useMemo, useState, type CSSProperties } from "react"
import { toast } from "sonner"

import { showAiEntry } from "@/components/ai/ai-availability"
import { useAiStatus } from "@/components/ai/use-ai-status"
import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"
import { EditableOnly } from "@/components/common/editable-only"
import { PageHeading } from "@/components/common/page-frame"
import { showUndoToast } from "@/components/common/undo-toast"
import { AiAskPanel } from "@/components/items/ai-ask-panel"
import { AiSearchBar } from "@/components/items/ai-search-bar"
import { DuplicateReview } from "@/components/items/duplicate-review"
import { discardItemDraft, newItemDraftKey, readItemDraft } from "@/components/items/item-draft"
import { ItemsBulkBar } from "@/components/items/items-bulk-bar"
import { countItemFilters, ItemsFilterPanel } from "@/components/items/items-filter-panel"
import { ItemsTable, type QuickAdjust } from "@/components/items/items-table"
import { PendingItems } from "@/components/offline/pending-items"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getApiErrorDetail } from "@/lib/api/client"
import type { SearchResponse } from "@/lib/api/ai-search"
import { adjustInventory, undoAdjustment } from "@/lib/api/inventory"
import type { ItemFilters, ItemRead } from "@/lib/api/items"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { invalidateItemWorkflowSurfaces, useItems } from "@/lib/hooks/use-items"
import { filtersFromSearchParams, filtersToSearchParams, hasStructuredFilters } from "@/lib/items/filters"

const SORTS = ["created_desc", "name_asc", "expiry_asc", "quantity_asc", "quantity_desc"] as const

export function ItemsListClient() {
  const t = useTranslations()
  const readOnly = useReadOnly()
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const describe = useApiErrorMessage()
  const ai = useAiStatus()
  const showAi = showAiEntry(ai)
  const currentUserId = useAuthStore((state) => state.user?.id)
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const panelId = useId()
  const filters = useMemo<ItemFilters>(
    () => filtersFromSearchParams(new URLSearchParams(params.toString())),
    [params],
  )

  const rememberedKey = "ims-filter:" + currentUserId
  const [remembered, setRemembered] = useState("")
  const [draftName, setDraftName] = useState<string | null>(null)
  useEffect(() => {
    if (!currentUserId) return
    const draft = readItemDraft(newItemDraftKey(currentUserId))
    setDraftName(draft ? String(draft.name ?? "").trim() : null)
  }, [currentUserId])
  const encoded = filtersToSearchParams(filters).toString()
  useEffect(() => {
    if (!currentUserId) return
    try {
      const saved = sessionStorage.getItem(rememberedKey) ?? ""
      setRemembered(saved)
      if (saved && !params.toString()) router.replace(`/items?${saved}`, { scroll: false })
    } catch { /* Storage unavailable; URL filters still work. */ }
  }, [rememberedKey, currentUserId, params, router])
  const remember = useCallback((value: string) => {
    try {
      if (value) sessionStorage.setItem(rememberedKey, value)
      else sessionStorage.removeItem(rememberedKey)
      setRemembered(value)
      if (value) toast.success(t("living.filterSaved"))
    } catch { toast.error(t("living.failed")) }
  }, [rememberedKey, t])

  const selectedScope = filters.householdId ?? filters.ownerScope ?? "visible"
  const filterCount = countItemFilters(filters)
  const [filtersOpen, setFiltersOpen] = useState(filterCount > 0)
  const [searchInput, setSearchInput] = useState(filters.q ?? "")
  const [aiMode, setAiMode] = useState(false)
  const [scopedAiResult, setAiResult] = useState<{ scope: string; result: SearchResponse } | null>(null)
  const aiResult = scopedAiResult?.scope === selectedScope ? scopedAiResult.result : null
  const [duplicatesOpen, setDuplicatesOpen] = useState(false)
  useEffect(() => setSearchInput(filters.q ?? ""), [filters.q])

  const writeFilters = useCallback(
    (next: ItemFilters) => {
      const qs = filtersToSearchParams(next).toString()
      if (!qs && remembered) remember("")
      const href = (qs ? `${pathname}?${qs}` : pathname) as Route
      router.replace(href, { scroll: false })
    },
    [router, pathname, remembered, remember],
  )

  useEffect(() => {
    if (searchInput === (filters.q ?? "")) return
    const next = { ...filters, q: searchInput || undefined, page: 1 }
    const h = setTimeout(() => writeFilters(next), 300)
    // 打完字馬上點連結：換頁途中才寫回網址會把換頁蓋掉，那一下就像沒有反應。
    // 改在點下去的當下先記好搜尋文字，返回時也還在。
    const beforeLeaving = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("a[href]")) return
      clearTimeout(h)
      const qs = filtersToSearchParams(next).toString()
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname)
    }
    document.addEventListener("click", beforeLeaving, true)
    return () => {
      clearTimeout(h)
      document.removeEventListener("click", beforeLeaving, true)
    }
  }, [searchInput, filters, writeFilters, pathname])

  const { data, error, isError, isFetching, isLoading, refetch } = useItems(filters)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selecting, setSelecting] = useState(false)
  const [announce, setAnnounce] = useState("")
  const [adjustingId, setAdjustingId] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    const visibleIds = new Set(data.items.map((item) => item.id))
    setSelectedIds((ids) => {
      const next = ids.filter((id) => visibleIds.has(id))
      return next.length === ids.length ? ids : next
    })
  }, [data])

  const selectedCount = selectedIds.length
  const expiryView = filters.expiry !== undefined || filters.sort === "expiry_asc"
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.per_page)) : 1
  const unfiltered = !filters.q && !hasStructuredFilters(filters)
  const firstRun = Boolean(data && data.total === 0 && unfiltered && selectedScope === "visible")

  const applyExpiryFilter = (value: "expired" | "expiring_soon" | undefined) => {
    writeFilters({
      ...filters,
      expiry: value,
      sort: value ? "expiry_asc" : undefined,
      page: 1,
    })
  }

  /** 樂觀更新：所有快取中的清單與單筆先套用新數量，失敗時重新抓回伺服器的值。 */
  const patchQuantity = (itemId: string, quantity: number) => {
    queryClient.setQueriesData({ queryKey: ["items"] }, (cached: unknown) => {
      if (!cached || typeof cached !== "object") return cached
      if ("items" in cached && Array.isArray(cached.items)) {
        return { ...cached, items: cached.items.map((row: ItemRead) => row.id === itemId ? { ...row, quantity } : row) }
      }
      return "id" in cached && cached.id === itemId ? { ...cached, quantity } : cached
    })
  }

  const quickAdjust = async (item: ItemRead, kind: QuickAdjust) => {
    if (adjustingId !== null) return
    setAdjustingId(item.id)
    patchQuantity(item.id, item.quantity + (kind === "use" ? -1 : 1))
    try {
      const result = await adjustInventory(item.id, { request_id: crypto.randomUUID(), reason: kind }, token)
      patchQuantity(item.id, result.quantity)
      invalidateItemWorkflowSurfaces(queryClient)
      const message = t(kind === "use" ? "items.list.tookOne" : "items.list.restockedOne", {
        name: item.name, quantity: result.quantity,
      })
      setAnnounce(message)
      showUndoToast(message, {
        undoLabel: t("state.undo"),
        onUndo: async () => {
          try {
            const undone = await undoAdjustment(item.id, result.id, token)
            patchQuantity(item.id, undone.quantity)
            invalidateItemWorkflowSurfaces(queryClient)
            const restored = t("items.list.adjustUndone", { name: item.name, quantity: undone.quantity })
            setAnnounce(restored)
            toast.success(restored)
          } catch (undoError) {
            toast.error(describe(undoError, t("inventory.actions.undoFailed")))
          }
        },
      })
    } catch (adjustError) {
      patchQuantity(item.id, item.quantity)
      invalidateItemWorkflowSurfaces(queryClient)
      const detail = getApiErrorDetail(adjustError)
      const message = detail === "insufficient_quantity"
        ? t("inventory.actions.insufficient")
        : describe(adjustError, t("inventory.actions.failed"))
      setAnnounce(message)
      toast.error(message)
    } finally {
      setAdjustingId(null)
    }
  }

  const clearSelection = () => {
    setSelectedIds([])
    setSelecting(false)
  }
  const clearAll = () => {
    setAiResult(null)
    setSearchInput("")
    writeFilters({})
  }

  // 手機的搜尋列只放搜尋框與「篩選」，AI 搜尋切換移到下一列，搜尋框才不會被擠短
  const aiToggle = (className: string) =>
    !showAi ? null : (
      <Button
        type="button"
        size="sm"
        variant={aiMode ? "secondary" : "outline"}
        className={className}
        aria-pressed={aiMode}
        onClick={() => {
          setAiMode((prev) => !prev)
          if (aiMode) setAiResult(null)
        }}
      >
        {t("ai.search.toggle")}
      </Button>
    )

  return (
    <div
      className="space-y-4"
      // 批次工具列出現時，讓捲動定位與鍵盤焦點避開它（globals.css 的 --ims-bottom-inset）
      style={selectedCount > 0 ? ({ "--ims-bottom-inset": "9rem" } as CSSProperties) : undefined}
    >
      <PageHeading title={t("nav.items")}>
        <EditableOnly>
          {/* 空白狀態已有「新增第一件物品」，標題旁不重複（DESIGN §7.1） */}
          {firstRun ? null : (
            <Button asChild>
              <Link href="/items/new">{t("items.list.new")}</Link>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={t("items.list.more")}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!showAi ? null : (
                <DropdownMenuItem className="min-h-11 lg:min-h-9" asChild>
                  <Link href="/items/drafts">{t("items.list.addFromPhotos")}</Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem className="min-h-11 lg:min-h-9" onSelect={() => setDuplicatesOpen(true)}>
                {t("items.list.findDuplicates")}
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11 lg:min-h-9" asChild>
                <Link href="/items/trash">{t("items.trash.title")}</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </EditableOnly>
      </PageHeading>

      <PendingItems />

      {/* 新增到一半離開（或登入逾時）留下的內容：在清單上提醒，一步回去（RO-05） */}
      {draftName !== null ? (
        <p role="status" data-testid="new-item-draft-notice" className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
          <span className="min-w-0 wrap-anywhere">
            {t("items.list.draftPending", { name: draftName || t("items.list.draftUntitled") })}
          </span>
          <Link href="/items/new" className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline">
            {t("items.form.draftResume")}
          </Link>
          <Button
            type="button"
            variant="link"
            className="min-h-11 px-0 text-muted-foreground"
            onClick={() => {
              if (currentUserId) discardItemDraft(newItemDraftKey(currentUserId))
              setDraftName(null)
            }}
          >
            {t("items.list.draftDiscard")}
          </Button>
        </p>
      ) : null}

      <div className="space-y-3">
        <div className="flex gap-2" role="search">
          <Input
            type="search"
            className="min-w-0 flex-1"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t("items.list.searchPlaceholder")}
            aria-label={t("items.list.searchLabel")}
          />
          {aiToggle("hidden sm:inline-flex")}
          <Button
            type="button"
            variant="outline"
            className="lg:hidden"
            aria-expanded={filtersOpen}
            aria-controls={panelId}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {filterCount > 0 ? t("items.list.filtersActive", { count: filterCount }) : t("items.list.showFilters")}
          </Button>
        </div>

        <ItemsFilterPanel
          id={panelId}
          filters={filters}
          expanded={filtersOpen}
          onChange={(next) => {
            setAiResult(null)
            setSelectedIds([])
            writeFilters(next)
          }}
          remember={{
            canSave: Boolean(encoded) && encoded !== remembered,
            canForget: Boolean(remembered),
            onSave: () => remember(encoded),
            onForget: () => remember(""),
          }}
        />

        {aiMode && showAi ? (
          <AiSearchBar
            key={selectedScope}
            onResults={(result) => setAiResult(result ? { scope: selectedScope, result } : null)}
            ownerScope={filters.ownerScope}
            householdId={filters.householdId}
          />
        ) : null}

        {aiMode && aiResult !== null && aiResult.total > 0 ? (
          <AiAskPanel itemIds={aiResult.items.map((item) => item.id)} />
        ) : null}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("items.list.expiryFilterLabel")}>
            {([undefined, "expired", "expiring_soon"] as const).map((value) => (
              <Button
                key={value ?? "all"}
                type="button"
                size="sm"
                variant={filters.expiry === value ? "secondary" : "outline"}
                aria-pressed={filters.expiry === value}
                onClick={() => applyExpiryFilter(value)}
              >
                {t(value === "expired" ? "items.list.expiryExpired" : value === "expiring_soon" ? "items.list.expirySoon" : "items.list.expiryAll")}
              </Button>
            ))}
            {/* 低庫存與到期是兩回事，可以同時開（RO-17） */}
            <Button
              type="button"
              size="sm"
              variant={filters.lowStock ? "secondary" : "outline"}
              aria-pressed={filters.lowStock === true}
              data-testid="low-stock-filter"
              onClick={() => writeFilters({ ...filters, lowStock: filters.lowStock ? undefined : true, page: 1 })}
            >
              {t("items.list.lowStock")}
            </Button>
            {/* 從首頁「還沒選位置」過來時才出現，按一下就回到全部 */}
            {filters.unplaced ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-pressed
                onClick={() => writeFilters({ ...filters, unplaced: undefined, page: 1 })}
              >
                {t("items.list.unplaced")}
              </Button>
            ) : null}
            {aiToggle("sm:hidden")}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {data && data.total > 0 ? (
              <p className="text-sm tabular-nums text-muted-foreground" data-testid="items-total">
                {t("items.list.total", { count: data.total })}
              </p>
            ) : null}
            <Select
              value={filters.sort ?? "created_desc"}
              onValueChange={(next) =>
                writeFilters({ ...filters, sort: next === "created_desc" ? undefined : (next as ItemFilters["sort"]), page: 1 })
              }
            >
              <SelectTrigger aria-label={t("items.list.sort.label")} className="w-auto gap-2 sm:min-h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {SORTS.map((sort) => <SelectItem key={sort} value={sort}>{t(`items.list.sort.${sort}`)}</SelectItem>)}
              </SelectContent>
            </Select>
            {readOnly || !data?.items.length ? null : (
              <Button
                type="button"
                variant={selecting ? "secondary" : "outline"}
                size="sm"
                className="md:hidden"
                aria-pressed={selecting}
                onClick={() => (selecting ? clearSelection() : setSelecting(true))}
              >
                {t(selecting ? "items.list.selectDone" : "items.list.select")}
              </Button>
            )}
          </div>
        </div>
      </div>

      <p aria-live="polite" data-testid="items-list-announce" className="sr-only">
        {announce}
      </p>

      {isLoading ? (
        <BlockLoading rows={8} />
      ) : !data ? (
        isError ? <BlockError error={error} onRetry={() => void refetch()} retrying={isFetching} message={t("items.list.loadFailed")} /> : null
      ) : (
        <>
          {isError ? (
            <BlockError message={t("items.list.refreshFailed")} onRetry={() => void refetch()} retrying={isFetching} />
          ) : null}
          {data.page > totalPages ? (
            <BlockEmpty
              action={
                <Button type="button" variant="outline" onClick={() => writeFilters({ ...filters, page: totalPages })}>
                  {t("items.list.returnToPage", { page: totalPages })}
                </Button>
              }
            >
              {t("items.list.pageUnavailable")}
            </BlockEmpty>
          ) : data.items.length === 0 ? (
            firstRun ? (
              <BlockEmpty
                action={
                  <EditableOnly>
                    <Button asChild>
                      <Link href="/items/new">{t("items.list.emptyCta")}</Link>
                    </Button>
                  </EditableOnly>
                }
              >
                {t("items.list.empty")}
              </BlockEmpty>
            ) : (
              <BlockEmpty
                action={
                  <Button type="button" variant="outline" onClick={clearAll}>
                    {t("items.list.clearSearchAndFilters")}
                  </Button>
                }
              >
                {t("items.list.noResults")}
              </BlockEmpty>
            )
          ) : (
            <>
              <ItemsTable
                items={data.items}
                selectedIds={readOnly ? undefined : selectedIds}
                onSelectionChange={readOnly ? undefined : setSelectedIds}
                getRowDisabled={(row) => currentUserId != null && row.owner_id !== currentUserId}
                selecting={selecting}
                expiryMode={expiryView}
                onAdjust={readOnly ? undefined : (row, kind) => void quickAdjust(row, kind)}
                canAdjust={(row) => row.can_edit}
                adjustingId={adjustingId}
                sort={filters.sort}
                onSortChange={(sort) => writeFilters({ ...filters, sort, page: 1 })}
              />
              {totalPages > 1 ? (
                <nav aria-label={t("a11y.pagination")} className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
                  <span className="tabular-nums">{t("items.list.page", { page: data.page, total: totalPages })}</span>
                  <div className="flex gap-2">
                    <Button
                      variant="outline" size="sm"
                      disabled={data.page <= 1}
                      onClick={() => writeFilters({ ...filters, page: Math.max(1, (filters.page ?? 1) - 1) })}
                    >
                      {t("items.list.previousPage")}
                    </Button>
                    <Button
                      variant="outline" size="sm"
                      disabled={data.page * data.per_page >= data.total}
                      onClick={() => writeFilters({ ...filters, page: (filters.page ?? 1) + 1 })}
                    >
                      {t("items.list.nextPage")}
                    </Button>
                  </div>
                </nav>
              ) : null}
              {selectedCount > 0 ? (
                <ItemsBulkBar selectedIds={selectedIds} onDone={clearSelection} onClear={clearSelection} />
              ) : null}
            </>
          )}
        </>
      )}

      {readOnly ? null : <DuplicateReview open={duplicatesOpen} onOpenChange={setDuplicatesOpen} />}
    </div>
  )
}
