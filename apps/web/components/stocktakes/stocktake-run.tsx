'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { BackLink } from '@/components/common/back-link'
import { BlockEmpty, BlockError, BlockLoading } from '@/components/common/block-state'
import { PageFrame, PageTitle } from '@/components/common/page-frame'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { isApiError, NetworkError } from '@/lib/api/client'
import { getItem, listItems, type ItemRead } from '@/lib/api/items'
import {
  assignStocktakePartition,
  cancelStocktake,
  completeStocktake,
  getStocktake,
  scanStocktakeItem,
  type StocktakeDetail,
  type StocktakeItemRead,
} from '@/lib/api/stocktakes'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken, useCurrentUser } from '@/lib/auth/use-auth'
import { useReadOnly } from '@/lib/auth/use-readonly'
import { formatDateTime } from '@/lib/format/date'
import { useGroup } from '@/lib/hooks/use-groups'
import { useOnline } from '@/lib/offline/runtime'
import {
  discardOfflineCount, listOfflineStocktakes, prepareOfflineStocktake,
  recordOfflineCount, removeOfflineStocktake, syncOfflineStocktake, type OfflineStocktake,
} from '@/lib/offline/stocktake'
import { cn } from '@/lib/utils'

const MAX_STORED_QUANTITY = 2_147_483_647
const TZ = 'Asia/Taipei'

type ScannedRow = StocktakeDetail['items'][number]
type View = 'todo' | 'counted' | 'diff'

/** 盤點畫面用到的物品欄位；連線時來自物品清單，離線時來自這台裝置存的那一份。 */
interface CatalogItem {
  id: string
  name: string
  quantity: number
  unit: string | null
  barcode: string | null
  locationId: number | null
  locationName: string | null
  updatedAt?: string
}

/** 手機：名稱與帳面數量在左、輸入在右；桌面多一欄放帳面數量。 */
const rowGrid = cn(
  'grid items-center gap-x-3 gap-y-1 px-3 py-2 grid-cols-[minmax(0,1fr)_auto]',
  "[grid-template-areas:'name_act'_'meta_act']",
  "lg:grid-cols-[minmax(0,1fr)_14rem_auto] lg:px-4 lg:[grid-template-areas:'name_meta_act']",
)

function formatDelta(delta: number) {
  return delta > 0 ? `+${delta}` : String(delta)
}

/** 一次把範圍內的物品全部讀進來（每頁 100）：盤點要能沿著位置一路走完，不翻頁。 */
async function loadCatalog(householdId: string | null, ownerId: string, token: string | null): Promise<ItemRead[]> {
  const items: ItemRead[] = []
  for (let page = 1; page <= 50; page += 1) {
    const response = await listItems({
      page, perPage: 100, sort: 'name_asc',
      ownerScope: householdId ? 'household' : 'mine',
      ...(householdId && { householdId }),
    }, token)
    items.push(...response.items)
    if (page * 100 >= response.total) break
  }
  return items.filter((item) => householdId || item.owner_id === ownerId)
}

function CountRow({
  item, name, recorded, queued, lockedBy, busy, error, editable, onRecord,
}: {
  item: CatalogItem | undefined
  name: string
  recorded?: ScannedRow
  /** 離線時存在這台裝置、還沒送出的數量。 */
  queued?: number
  lockedBy?: string
  busy: boolean
  error?: string
  editable: boolean
  onRecord: (actual: number, note: string, fromInput: boolean) => void
}) {
  const t = useTranslations('stocktakes')
  const tr = useTranslations('inventoryReview')
  const locale = useLocale()
  const expected = recorded?.expected_quantity ?? item?.quantity ?? 0
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(String(recorded?.actual_quantity ?? expected))
  const [note, setNote] = useState(recorded?.note ?? '')
  const showForm = editable && item !== undefined && !lockedBy && queued === undefined && (!recorded || editing)
  const same = value === String(expected)
  const valid = /^\d+$/.test(value) && Number(value) <= MAX_STORED_QUANTITY
  const amount = (count: number) => [count, item?.unit].filter((part) => part !== null && part !== undefined && part !== '').join(' ')
  const delta = recorded ? recorded.actual_quantity - recorded.expected_quantity : 0

  return (
    <li className={rowGrid} data-testid="stocktake-row" data-item={item?.id ?? recorded?.item_id}>
      <p className="min-w-0 break-words text-sm font-medium [grid-area:name]">
        {item || recorded ? (
          <Link href={`/items/${item?.id ?? recorded?.item_id}` as never} className="hover:underline">{name}</Link>
        ) : name}
      </p>
      <div className="min-w-0 text-sm text-muted-foreground tabular-nums [grid-area:meta] lg:text-right">
        {recorded && !showForm ? (
          <p>
            <span>{t('countedLine', { expected: recorded.expected_quantity, actual: recorded.actual_quantity })}</span>
            {delta !== 0 ? (
              <span className={cn('ml-2 font-medium', delta < 0 ? 'text-destructive' : 'text-foreground')}>{formatDelta(delta)}</span>
            ) : null}
          </p>
        ) : queued !== undefined ? (
          <p>{t('countedLine', { expected, actual: queued })} · {t('offlinePending')}</p>
        ) : (
          <p>{t('book', { amount: amount(expected) })}</p>
        )}
        {recorded && !showForm ? (
          <p className="text-xs lg:hidden">
            {tr(`source.${recorded.count_source ?? 'recorded'}`, { date: formatDateTime(recorded.counted_at ?? recorded.scanned_at, locale, TZ) })}
          </p>
        ) : null}
        {recorded?.note && !showForm ? <p className="break-words text-xs">{recorded.note}</p> : null}
        {lockedBy ? <p>{t('lockedBy', { name: lockedBy })}</p> : null}
      </div>
      <div className="flex items-center justify-end gap-2 [grid-area:act]">
        {showForm ? (
          <form method="post"
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (!valid || busy) return
              const fromInput = document.activeElement instanceof HTMLInputElement
              onRecord(Number(value), note, fromInput)
              setEditing(false)
            }}
          >
            <Input
              id={`count-${item.id}`}
              aria-label={t('quantityFor', { name })}
              aria-invalid={!valid}
              className="h-11 w-24 text-right tabular-nums"
              type="number" inputMode="numeric" min={0} max={MAX_STORED_QUANTITY} step={1}
              value={value}
              disabled={busy}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setValue(event.target.value)}
            />
            <Button type="submit" variant={same && !recorded ? 'outline' : 'default'} className="w-[4.5rem] px-2" disabled={busy || !valid}
              aria-label={t(same && !recorded ? 'sameFor' : 'recordFor', { name })}>
              {t(same && !recorded ? 'same' : 'record')}
            </Button>
          </form>
        ) : recorded && editable && item && !lockedBy && queued === undefined ? (
          <Button type="button" variant="ghost" size="sm" aria-label={t('recountFor', { name })} onClick={() => setEditing(true)}>
            {t('recount')}
          </Button>
        ) : null}
      </div>
      {showForm && valid && !same ? (
        <Input
          aria-label={t('noteFor', { name })}
          className="col-span-full h-11"
          maxLength={500}
          placeholder={t('notePlaceholder')}
          value={note}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (!busy) onRecord(Number(value), note, true)
            setEditing(false)
          }}
        />
      ) : null}
      {showForm && !valid ? (
        <p role="alert" className="col-span-full text-sm text-destructive">{t('invalidQuantity', { max: MAX_STORED_QUANTITY })}</p>
      ) : null}
      {error ? <p role="alert" className="col-span-full text-sm text-destructive">{error}</p> : null}
    </li>
  )
}

/** /stocktakes/[id]：一次盤點。進度固定在上方，物品照位置排成一列一件，一按「相同」或打數字按 Enter。 */
export function StocktakeRun({ id }: { id: string }) {
  const t = useTranslations('stocktakes')
  const tf = useTranslations('familyPlus')
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const token = useAccessToken()
  const ownerId = useCurrentUser()?.id
  const readOnly = useReadOnly()
  const online = useOnline()
  const queryClient = useQueryClient()
  const explain = useApiErrorMessage()
  const [offlineSessions, setOfflineSessions] = useState<OfflineStocktake[]>([])
  const [offlineBusy, setOfflineBusy] = useState(false)
  const [offlineError, setOfflineError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null)
  const [closeError, setCloseError] = useState<string | null>(null)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [liveMessage, setLiveMessage] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!ownerId) return
    void listOfflineStocktakes(ownerId).then(setOfflineSessions).catch(() => {})
  }, [ownerId])
  const offlineSession = offlineSessions.find((row) => row.session.id === id)

  const detailQuery = useQuery({
    queryKey: ['stocktakes', id],
    queryFn: () => getStocktake(id, token),
    enabled: token !== null && online,
    // 家庭盤點時其他人也在記：每 4 秒跟上進度
    refetchInterval: (query) => (query.state.data?.household_id && query.state.data.status === 'open' ? 4000 : false),
  })
  const session = detailQuery.data ?? offlineSession?.session ?? null
  const householdId = session?.household_id ?? null
  const isOpen = session?.status === 'open'
  const group = useGroup(householdId)
  const writers = group.data?.members.filter((member) => member.role !== 'viewer') ?? []

  const itemsQuery = useQuery({
    queryKey: ['items', 'stocktake-all', ownerId, householdId],
    queryFn: () => loadCatalog(householdId, ownerId as string, token),
    enabled: token !== null && ownerId !== undefined && online && session !== null,
  })

  const catalog = useMemo<CatalogItem[]>(() => {
    if (itemsQuery.data) {
      return itemsQuery.data.map((item) => ({
        id: item.id, name: item.name, quantity: item.quantity, unit: item.unit ?? null, barcode: item.barcode ?? null,
        locationId: item.location?.id ?? null, locationName: item.location?.path ?? item.location?.name ?? null,
        updatedAt: item.updated_at,
      }))
    }
    if (online || !offlineSession) return []
    return offlineSession.catalog.map((entry) => ({
      id: entry.id, name: entry.name, quantity: entry.quantity, unit: null, barcode: entry.barcode,
      locationId: null, locationName: null, updatedAt: entry.updated_at,
    }))
  }, [itemsQuery.data, online, offlineSession])
  const catalogById = useMemo(() => new Map(catalog.map((item) => [item.id, item])), [catalog])

  const scanned = useMemo(() => detailQuery.data?.items ?? [], [detailQuery.data])
  const recordedById = useMemo(() => new Map(scanned.map((row) => [row.item_id, row])), [scanned])
  const queuedById = new Map((offlineSession?.counts ?? []).map((count) => [count.item_id, count]))

  // 盤過但已不在清單裡的物品（刪除或移走）：另外查名稱，查不到就說明是已刪除的物品
  const missingIds = scanned.map((row) => row.item_id).filter((itemId) => !catalogById.has(itemId)).slice(0, 50)
  const missingItems = useQueries({
    queries: missingIds.map((itemId) => ({
      queryKey: ['items', 'stocktake-recorded', ownerId, itemId],
      queryFn: () => getItem(itemId, token),
      enabled: token !== null && online && itemsQuery.isSuccess,
      staleTime: 60_000,
      retry: false,
    })),
  })
  const extraNames = new Map(missingItems.flatMap((query) => (query.data ? [[query.data.id, query.data.name] as const] : [])))
  const nameOf = (itemId: string) =>
    catalogById.get(itemId)?.name ?? extraNames.get(itemId) ?? queuedById.get(itemId)?.item_name ?? t('unknownItem')

  const lockedBy = (item: CatalogItem) => {
    const assignee = detailQuery.data?.partitions?.find((partition) => partition.location_id === item.locationId)?.assignee_id
    if (!assignee || assignee === ownerId) return undefined
    return writers.find((member) => member.user_id === assignee)?.username ?? tf('assigneeUnavailable')
  }

  const keyword = search.trim().toLocaleLowerCase()
  const matches = (item: { name: string; barcode?: string | null; locationName?: string | null }) =>
    !keyword || `${item.name} ${item.barcode ?? ''} ${item.locationName ?? ''}`.toLocaleLowerCase().includes(keyword)
  const todo = catalog.filter((item) => !recordedById.has(item.id) && !queuedById.has(item.id))
  const todoShown = todo.filter(matches)
  const diffRows = scanned.filter((row) => row.actual_quantity !== row.expected_quantity)
  const total = new Set([...catalog.map((item) => item.id), ...scanned.map((row) => row.item_id)]).size
  const countedTotal = new Set([...scanned.map((row) => row.item_id), ...queuedById.keys()]).size
  const summary = scanned.reduce((sum, row) => {
    const delta = row.actual_quantity - row.expected_quantity
    if (delta === 0) sum.matched += 1
    else if (delta < 0) sum.missing += 1
    else sum.over += 1
    sum.totalDelta += delta
    return sum
  }, { matched: 0, missing: 0, over: 0, totalDelta: 0 })

  const paramView = params.get('show')
  const view: View = paramView === 'counted' || paramView === 'diff' || paramView === 'todo' ? paramView : isOpen ? 'todo' : 'counted'
  function setView(next: string) {
    const query = new URLSearchParams(params.toString())
    query.set('show', next)
    router.replace(`${pathname}?${query}` as never, { scroll: false })
  }

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['stocktakes'] })

  const scan = useMutation({
    networkMode: 'always',
    mutationFn: async (input: { item: CatalogItem; actual: number; note: string; nextId?: string; fromInput: boolean }) => {
      const body = {
        item_id: input.item.id, actual_quantity: input.actual, note: input.note.trim() || null,
        ...(householdId && {
          base_scanned_at: recordedById.get(input.item.id)?.scanned_at ?? null,
          base_updated_at: input.item.updatedAt,
          expected_quantity: input.item.quantity,
        }),
      }
      const queueLocally = async () => {
        if (householdId) throw new Error('household counts require a connection')
        if (!offlineSession) throw new Error('offline preparation required')
        const next = await recordOfflineCount(offlineSession, {
          ...body, item_name: input.item.name, expected_quantity: input.item.quantity, status: 'pending',
        })
        setOfflineSessions((rows) => rows.map((row) => (row.key === next.key ? next : row)))
        return null
      }
      if (!online) return queueLocally()
      try {
        return await scanStocktakeItem(id, body, token)
      } catch (error) {
        // 連不上時，準備過離線資料的個人盤點先存在這台裝置；其他情況照實回報連線問題
        if (error instanceof NetworkError && !householdId && offlineSession) return queueLocally()
        throw error
      }
    },
    onMutate: (input) => {
      setPendingId(input.item.id)
      setRowError(null)
    },
    onSuccess: (row: StocktakeItemRead | null, input) => {
      setLiveMessage(t('readyForNext'))
      if (row === null) toast(t('offlineSaved'))
      else {
        // 先把這一筆放進畫面上的紀錄，這一列立刻移到「已盤」，再向伺服器對帳
        queryClient.setQueryData<StocktakeDetail>(['stocktakes', id], (old) => old
          ? { ...old, items: [...old.items.filter((entry) => entry.item_id !== row.item_id), row] } : old)
        void invalidate()
      }
      if (!input.fromInput) return
      // 鍵盤操作：還有下一列就跳過去；搜尋（或掃描器）只找到這一件時，清空並回到搜尋欄
      window.requestAnimationFrame(() => {
        if (input.nextId) document.getElementById(`count-${input.nextId}`)?.focus()
        else if (search) {
          setSearch('')
          searchRef.current?.focus()
        }
      })
    },
    onError: (error, input) => {
      let message = !online && !offlineSession ? t('prepareFirst') : explain(error, t('toast.scanFailed'))
      if (householdId && isApiError(error) && error.status === 409) {
        message = t('countConflict')
        void itemsQuery.refetch()
        void invalidate()
      } else if (householdId && isApiError(error) && error.status === 403) {
        message = tf('assignedElsewhere')
        void invalidate()
      }
      setRowError({ id: input.item.id, message })
    },
    onSettled: () => setPendingId(null),
  })

  const assign = useMutation({
    mutationFn: (body: { location_id: number | null; assignee_id: string | null }) => assignStocktakePartition(id, body, token),
    onSuccess: (detail) => queryClient.setQueryData(['stocktakes', detail.id], detail),
    onError: () => toast.error(tf('assignmentFailed')),
  })

  const complete = useMutation({
    mutationFn: () => completeStocktake(id, token),
    onMutate: () => setCloseError(null),
    onSuccess: () => {
      setCompleteOpen(false)
      toast.success(t('toast.completed'))
      void invalidate()
      for (const key of ['items', 'stats', 'inventory-review', 'home']) void queryClient.invalidateQueries({ queryKey: [key] })
    },
    onError: (error) => {
      setCompleteOpen(false)
      if (isApiError(error) && error.status === 409) {
        const detail = (error.body as { detail?: { code?: unknown; item_id?: unknown } } | null)?.detail
        if (typeof detail?.item_id === 'string') {
          const item = nameOf(detail.item_id)
          if (detail.code === 'stocktake_item_unavailable') return setCloseError(t('toast.itemUnavailable', { item }))
          if (detail.code === 'stocktake_insufficient_quantity') return setCloseError(t('toast.insufficientQuantity', { item }))
          if (detail.code === 'stocktake_recount_required') return setCloseError(t('toast.recountRequired', { item }))
        }
      }
      setCloseError(explain(error, t('toast.resolveFailed')))
    },
  })

  const cancel = useMutation({
    mutationFn: () => cancelStocktake(id, token),
    onMutate: () => setCloseError(null),
    onSuccess: () => {
      toast.success(t('toast.cancelled'))
      void invalidate()
      router.push('/stocktakes' as never)
    },
    onError: (error) => {
      setCancelOpen(false)
      setCloseError(explain(error, t('toast.resolveFailed')))
    },
  })

  const busy = offlineBusy || complete.isPending || cancel.isPending
  const canManage = !readOnly && isOpen && session?.can_manage !== false
  const canCount = !readOnly && isOpen && !(householdId && !online)
  const uncounted = Math.max(0, total - countedTotal)
  const closeDisabled = busy || scan.isPending || !online || Boolean(offlineSession?.counts.length) || !detailQuery.isSuccess

  function requestComplete() {
    if (closeDisabled) return
    if (diffRows.length > 0 || uncounted > 0) setCompleteOpen(true)
    else complete.mutate()
  }

  async function offlineAction(action: () => Promise<void>, failure: string) {
    setOfflineBusy(true)
    setOfflineError(null)
    try {
      await action()
    } catch {
      setOfflineError(failure)
    } finally {
      setOfflineBusy(false)
    }
  }
  const replaceOffline = (row: OfflineStocktake) =>
    setOfflineSessions((rows) => [...rows.filter((old) => old.key !== row.key), row])

  const prepareOffline = () => offlineAction(async () => {
    if (!ownerId || !session || !token) return
    const row = await prepareOfflineStocktake(ownerId, session, token)
    replaceOffline(row)
    toast.success(t('offlinePrepared', { count: row.catalog.length }))
  }, t('offlinePrepareFailed'))

  const syncOffline = () => offlineAction(async () => {
    if (!offlineSession || !token) return
    const row = await syncOfflineStocktake(offlineSession, token)
    replaceOffline(row)
    await invalidate()
    if (row.counts.some((count) => count.status === 'conflict')) setOfflineError(t('offlineConflictHint'))
    else if (row.counts.length) setOfflineError(t('offlineSyncFailed'))
    else toast.success(t('offlineSynced'))
  }, t('offlineSyncFailed'))

  const discardCount = (itemId: string) => offlineAction(async () => {
    if (offlineSession) replaceOffline(await discardOfflineCount(offlineSession, itemId))
  }, t('offlineSyncFailed'))

  const clearSnapshot = () => offlineAction(async () => {
    if (!offlineSession) return
    await removeOfflineStocktake(offlineSession)
    setOfflineSessions((rows) => rows.filter((old) => old.key !== offlineSession.key))
  }, t('offlineSyncFailed'))

  if (!session) {
    return (
      <PageFrame>
        <BackLink href="/stocktakes">{t('title')}</BackLink>
        {detailQuery.isError ? (
          <BlockError
            error={detailQuery.error}
            message={isApiError(detailQuery.error) && detailQuery.error.status === 404 ? t('notFound') : undefined}
            onRetry={isApiError(detailQuery.error) && detailQuery.error.status === 404 ? undefined : () => void detailQuery.refetch()}
          />
        ) : online ? <BlockLoading rows={6} /> : <BlockEmpty>{t('prepareFirst')}</BlockEmpty>}
      </PageFrame>
    )
  }

  // 未盤的照位置分段，才能在家裡一區一區走；離線資料沒有位置，就是一段
  const sections = new Map<string, CatalogItem[]>()
  for (const item of todoShown) {
    const key = item.locationName ?? ''
    sections.set(key, [...(sections.get(key) ?? []), item])
  }
  const sectionList = [...sections.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, locale)))
  const todoOrder = sectionList.flatMap(([, items]) => items)
  const listedRows = (view === 'diff' ? diffRows : scanned)
    .filter((row) => matches({ name: nameOf(row.item_id), barcode: catalogById.get(row.item_id)?.barcode }))
    .sort((a, b) => nameOf(a.item_id).localeCompare(nameOf(b.item_id), locale))
  const queuedRows = view === 'counted' ? [...queuedById.values()].filter((count) => matches({ name: count.item_name })) : []
  const record = (item: CatalogItem) => (actual: number, note: string, fromInput: boolean) => {
    const index = todoOrder.findIndex((entry) => entry.id === item.id)
    scan.mutate({ item, actual, note, fromInput, nextId: todoOrder[index + 1]?.id })
  }
  const showOfflineFirst = Boolean(offlineSession?.counts.length) || !online

  const offlinePanel = !householdId && isOpen && !readOnly ? (
    <section aria-label={t('offlineTitle')} className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {!online ? <p className="font-medium">{t('offline')}</p> : null}
        {offlineSession ? (
          <p className="text-muted-foreground">
            {t('preparedAt', { date: formatDateTime(offlineSession.prepared_at, locale, TZ), count: offlineSession.catalog.length })}
          </p>
        ) : null}
        <Button type="button" variant="outline" size="sm" disabled={!online || busy || Boolean(offlineSession?.counts.length)} onClick={() => void prepareOffline()}>
          {t('prepareOffline')}
        </Button>
        {offlineSession && !offlineSession.counts.length ? (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void clearSnapshot()}>{t('clearSnapshot')}</Button>
        ) : null}
        {offlineSession?.counts.length ? (
          <Button type="button" size="sm" disabled={!online || busy} onClick={() => void syncOffline()}>
            {t('syncOffline', { count: offlineSession.counts.length })}
          </Button>
        ) : null}
      </div>
      {offlineError ? <p role="alert" className="text-destructive">{offlineError}</p> : null}
      {offlineSession?.counts.length ? (
        <ul className="divide-y border-y">
          {offlineSession.counts.map((count) => (
            <li key={count.item_id} className="flex flex-wrap items-center justify-between gap-2 py-1">
              <span className="min-w-0 break-words tabular-nums">
                {count.item_name}：{t('countedLine', { expected: count.expected_quantity, actual: count.actual_quantity })}
                {' · '}{count.status === 'conflict' ? t('offlineConflict') : t('offlinePending')}
                {count.current_count != null ? ` · ${t('newerCount', { count: count.current_count })}` : ''}
              </span>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void discardCount(count.item_id)}>{t('discardOffline')}</Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  ) : null

  return (
    <PageFrame className="[--ims-top-inset:10rem]">
      <div>
        <BackLink href="/stocktakes">{t('title')}</BackLink>
        <PageTitle>{session.name}</PageTitle>
        <p className="mt-1 text-sm text-muted-foreground">
          {[
            householdId ? group.data?.name : null,
            isOpen ? t('startedAt', { date: formatDateTime(session.started_at, locale, TZ) })
              : `${t(`status.${session.status}`)} · ${formatDateTime(session.completed_at ?? session.started_at, locale, TZ)}`,
          ].filter(Boolean).join(' · ')}
        </p>
      </div>

      <div className={cn('space-y-2 border-b bg-canvas py-2', isOpen && 'sticky top-14 z-20 lg:top-16')} data-testid="stocktake-progress">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-medium tabular-nums">
            {isOpen && (itemsQuery.isSuccess || !online) ? t('progress', { counted: countedTotal, total }) : t('progressCounted', { counted: countedTotal })}
            <span className="ml-3 font-normal text-muted-foreground">{t('diffCount', { count: diffRows.length })}</span>
          </p>
          {canManage ? (
            <Button type="button" size="sm" disabled={closeDisabled} onClick={requestComplete}>
              {complete.isPending ? t('completing') : t('complete')}
            </Button>
          ) : null}
        </div>
        {isOpen ? (
          <div role="progressbar" aria-label={t('progressLabel')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={countedTotal}
            className="h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${total ? Math.min(100, (countedTotal / total) * 100) : 0}%` }} />
          </div>
        ) : null}
      </div>

      {closeError ? <p role="alert" className="text-sm text-destructive">{closeError}</p> : null}
      {householdId && !online ? <p role="status" className="text-sm text-muted-foreground">{tf('sharedOnline')}</p> : null}
      {showOfflineFirst ? offlinePanel : null}

      {householdId && detailQuery.data?.partitions?.length ? (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">{tf('partitionProgress')}</summary>
          <ul className="divide-y border-y">
            {detailQuery.data.partitions.map((partition) => (
              <li key={partition.location_id ?? 'none'} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <p className="font-medium">{partition.location_name ?? tf('unlocated')}</p>
                  <p className="tabular-nums text-muted-foreground">{tf('progress', { counted: partition.counted, total: partition.total })}</p>
                </div>
                {canManage && writers.length ? (
                  <select
                    aria-label={tf('assignLocation', { name: partition.location_name ?? tf('unlocated') })}
                    value={partition.assignee_id ?? ''} disabled={assign.isPending}
                    className="h-11 rounded-md border border-input bg-background px-2 text-base sm:text-sm"
                    onChange={(event) => assign.mutate({ location_id: partition.location_id, assignee_id: event.target.value || null })}>
                    <option value="">{tf('unassigned')}</option>
                    {writers.map((member) => <option key={member.user_id} value={member.user_id}>{member.username}</option>)}
                    {partition.assignee_id && !writers.some((member) => member.user_id === partition.assignee_id)
                      ? <option value={partition.assignee_id} disabled>{tf('assigneeUnavailable')}</option> : null}
                  </select>
                ) : partition.assignee_id ? (
                  <span>{writers.find((member) => member.user_id === partition.assignee_id)?.username ?? tf('assigneeUnavailable')}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Tabs value={view} onValueChange={setView}>
          <TabsList aria-label={t('viewLabel')} className="h-auto">
            {isOpen ? <TabsTrigger value="todo" className="min-h-11 tabular-nums">{t('tabs.todo', { count: todo.length })}</TabsTrigger> : null}
            <TabsTrigger value="counted" className="min-h-11 tabular-nums">{t('tabs.counted', { count: scanned.length + queuedById.size })}</TabsTrigger>
            <TabsTrigger value="diff" className="min-h-11 tabular-nums">{t('tabs.diff', { count: diffRows.length })}</TabsTrigger>
          </TabsList>
        </Tabs>
        <form method="post"
          className="sm:flex-1 lg:max-w-sm"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            // 掃描器掃完會送 Enter：只剩一件時直接跳到它的數量欄
            const exact = todo.filter((item) => item.barcode && item.barcode.toLocaleLowerCase() === keyword)
            const target = exact.length === 1 ? exact[0] : todoShown.length === 1 ? todoShown[0] : undefined
            if (target && view === 'todo') document.getElementById(`count-${target.id}`)?.focus()
          }}
        >
          <Input
            ref={searchRef}
            type="search"
            className="h-11"
            aria-label={t('searchLabel')}
            placeholder={t('searchLabel')}
            value={search}
            enterKeyHint="search"
            onChange={(event) => setSearch(event.target.value)}
          />
        </form>
      </div>

      {view === 'todo' ? (
        <section aria-label={t('tabs.todo', { count: todo.length })}>
          {online && itemsQuery.isPending ? <BlockLoading rows={6} /> : null}
          {itemsQuery.isError ? <BlockError error={itemsQuery.error} onRetry={() => void itemsQuery.refetch()} /> : null}
          {!online && !offlineSession ? <BlockEmpty>{t('prepareFirst')}</BlockEmpty> : null}
          {(itemsQuery.isSuccess || (!online && offlineSession)) && todoShown.length === 0 ? (
            <BlockEmpty>{keyword ? t('noMatch', { q: search.trim() }) : total === 0 ? t('noItems') : t('allCounted')}</BlockEmpty>
          ) : null}
          {sectionList.length ? (
            <div className="rounded-lg border bg-card">
              {sectionList.map(([location, items]) => (
                <section key={location} aria-label={location || t('noLocation')}>
                  {sectionList.length > 1 || location ? (
                    <h2 className="border-b bg-muted/50 px-3 py-1.5 text-xs font-medium text-muted-foreground first:rounded-t-lg lg:px-4">
                      {location || t('noLocation')}
                      <span className="ml-2 tabular-nums">{items.length}</span>
                    </h2>
                  ) : null}
                  <ul className="divide-y border-b last:border-b-0">
                    {items.map((item) => (
                      <CountRow
                        key={item.id}
                        item={item}
                        name={item.name}
                        lockedBy={lockedBy(item)}
                        busy={pendingId === item.id}
                        error={rowError?.id === item.id ? rowError.message : undefined}
                        editable={canCount}
                        onRecord={record(item)}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ) : null}
        </section>
      ) : (
        <section aria-label={t(view === 'diff' ? 'tabs.diff' : 'tabs.counted', { count: listedRows.length })}>
          {online && detailQuery.isPending ? <BlockLoading rows={4} /> : null}
          {detailQuery.isError && !detailQuery.data ? <BlockError error={detailQuery.error} onRetry={() => void detailQuery.refetch()} /> : null}
          {listedRows.length + queuedRows.length === 0 && !detailQuery.isPending ? (
            <BlockEmpty>{keyword ? t('noMatch', { q: search.trim() }) : view === 'diff' ? t('noDiff') : t('noScans')}</BlockEmpty>
          ) : null}
          {listedRows.length + queuedRows.length ? (
            <ul className="divide-y rounded-lg border bg-card">
              {queuedRows.map((count) => (
                <CountRow key={`queued-${count.item_id}`} item={catalogById.get(count.item_id)} name={count.item_name}
                  queued={count.actual_quantity} busy={false} editable={false} onRecord={() => {}} />
              ))}
              {listedRows.map((row) => {
                const item = catalogById.get(row.item_id)
                return (
                  <CountRow
                    key={row.id}
                    item={item}
                    name={nameOf(row.item_id)}
                    recorded={row}
                    lockedBy={item ? lockedBy(item) : undefined}
                    busy={pendingId === row.item_id}
                    error={rowError?.id === row.item_id ? rowError.message : undefined}
                    editable={canCount}
                    onRecord={item ? record(item) : () => {}}
                  />
                )
              })}
            </ul>
          ) : null}
        </section>
      )}

      {showOfflineFirst ? null : offlinePanel}
      {canManage ? (
        <div>
          <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" disabled={closeDisabled} onClick={() => setCancelOpen(true)}>
            {t('cancel')}
          </Button>
        </div>
      ) : null}
      <p aria-live="polite" className="sr-only">{liveMessage}</p>

      <AlertDialog open={completeOpen} onOpenChange={setCompleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(diffRows.length ? 'confirmCompleteTitle' : 'confirmCompleteTitlePlain')}</AlertDialogTitle>
            <AlertDialogDescription>
              {[
                diffRows.length ? t('confirmCompleteBody') : null,
                uncounted > 0 ? t('confirmCompleteUncounted', { count: uncounted }) : null,
              ].filter(Boolean).join('')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 text-sm">
            <p className="tabular-nums">
              {t('confirmCompleteSummary', {
                matched: summary.matched, missing: summary.missing, over: summary.over, totalDelta: formatDelta(summary.totalDelta),
              })}
            </p>
            {diffRows.length ? (
              <ul className="max-h-48 divide-y overflow-y-auto border-y" data-testid="stocktake-diff-list">
                {diffRows.map((row) => (
                  <li key={row.id} className="flex justify-between gap-3 py-1.5 tabular-nums">
                    <span className="min-w-0 break-words">{nameOf(row.item_id)}</span>
                    <span className="shrink-0">
                      {t('countedLine', { expected: row.expected_quantity, actual: row.actual_quantity })}
                      <span className={cn('ml-2 font-medium', row.actual_quantity < row.expected_quantity && 'text-destructive')}>
                        {formatDelta(row.actual_quantity - row.expected_quantity)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={complete.isPending}>{t('keepCounting')}</AlertDialogCancel>
            <AlertDialogAction disabled={closeDisabled} onClick={(event) => { event.preventDefault(); complete.mutate() }}>
              {complete.isPending ? t('completing') : t(diffRows.length ? 'completeAnyway' : 'complete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('cancelTitle', { name: session.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t('cancelBody', { count: scanned.length })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancel.isPending}>{t('keepCounting')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={cancel.isPending} onClick={(event) => { event.preventDefault(); cancel.mutate() }}>
              {t('cancel')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageFrame>
  )
}
