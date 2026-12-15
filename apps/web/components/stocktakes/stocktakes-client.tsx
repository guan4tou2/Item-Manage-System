'use client'

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ClipboardCheck, PackageSearch, RotateCcw, XCircle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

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
import { Badge } from '@/components/ui/badge'
import { EditableOnly } from '@/components/common/editable-only'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { useGroup, useGroups } from "@/lib/hooks/use-groups"
import { isApiError } from '@/lib/api/client'
import { getItem, listItems, type ItemListResponse, type ItemRead } from '@/lib/api/items'
import {
  cancelStocktake,
  completeStocktake,
  createStocktake,
  assignStocktakePartition,
  getStocktake,
  listStocktakes,
  scanStocktakeItem,
  type StocktakeDetail,
  type StocktakeRead,
} from '@/lib/api/stocktakes'
import { useAccessToken, useCurrentUser } from '@/lib/auth/use-auth'
import { cn } from '@/lib/utils'
import { useOnline } from '@/lib/offline/runtime'
import {
  discardOfflineCount, listOfflineStocktakes, prepareOfflineStocktake,
  recordOfflineCount, removeOfflineStocktake, syncOfflineStocktake, type OfflineStocktake,
} from '@/lib/offline/stocktake'
import { NetworkError } from '@/lib/api/client'

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  return new Date(value).toLocaleString(undefined, { timeZone: 'Asia/Taipei' })
}

function statusVariant(status: StocktakeRead['status']) {
  if (status === 'open') return 'default'
  if (status === 'completed') return 'secondary'
  return 'outline'
}

function StatusBadge({ status }: { status: StocktakeRead['status'] }) {
  const t = useTranslations()
  return <Badge variant={statusVariant(status)}>{t(`stocktakes.status.${status}`)}</Badge>
}

function deltaTone(delta: number) {
  if (delta === 0) return 'text-muted-foreground'
  if (delta > 0) return 'text-emerald-600 dark:text-emerald-400'
  return 'text-destructive'
}

function formatDelta(delta: number) {
  return delta > 0 ? `+${delta}` : String(delta)
}

type ScannedRow = StocktakeDetail['items'][number]

function rowDelta(row: ScannedRow) {
  return row.actual_quantity - row.expected_quantity
}

function summarizeRows(rows: ScannedRow[]) {
  return rows.reduce(
    (summary, row) => {
      const delta = rowDelta(row)
      if (delta === 0) summary.matched += 1
      else if (delta < 0) summary.missing += 1
      else summary.over += 1
      summary.totalDelta += delta
      return summary
    },
    { matched: 0, missing: 0, over: 0, totalDelta: 0 },
  )
}

const PICKER_PAGE_SIZE = 25
const MAX_STORED_QUANTITY = 2_147_483_647

function itemLabel(item: ItemRead) {
  return [`${item.name} (${item.quantity})`, item.location?.name, item.barcode]
    .filter(Boolean)
    .join(' · ')
}

function SummaryTile({
  label,
  value,
}: {
  label: string
  value: string | number
}) {
  return (
    <div className="min-w-0 py-1">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  )
}

function ScannedItemCard({
  row,
  item,
}: {
  row: ScannedRow
  item: ItemRead | undefined
}) {
  const t = useTranslations()
  const tr = useTranslations('inventoryReview')
  const delta = rowDelta(row)

  return (
    <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <Link
          href={`/items/${row.item_id}` as never}
          className="font-medium underline-offset-2 hover:underline"
        >
          {item?.name ?? row.item_id}
        </Link>
        <p className="text-muted-foreground mt-1 text-xs">
          {tr(`source.${row.count_source ?? 'recorded'}`, { date: formatDate(row.counted_at ?? row.scanned_at) })}
        </p>
        {row.note ? (
          <p className="text-muted-foreground mt-2 break-words text-sm">{row.note}</p>
        ) : null}
      </div>
      <div className="grid grid-cols-3 gap-2 text-right sm:min-w-56">
        <SummaryTile label={t('stocktakes.expected')} value={row.expected_quantity} />
        <SummaryTile label={t('stocktakes.actual')} value={row.actual_quantity} />
        <div className="rounded-md border bg-background px-3 py-2">
          <p className="text-muted-foreground text-xs">{t('stocktakes.delta')}</p>
          <p className={cn('mt-1 text-lg font-semibold tabular-nums', deltaTone(delta))}>
            {formatDelta(delta)}
          </p>
        </div>
      </div>
    </div>
  )
}

function SessionRow({
  active,
  row,
  onSelect,
  disabled,
}: {
  active: boolean
  row: StocktakeRead
  disabled: boolean
  onSelect: () => void
}) {
  const t = useTranslations()
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        'w-full rounded-lg border p-4 text-left transition-colors hover:bg-accent/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        active && 'border-primary bg-primary/5',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{row.name}</p>
        <StatusBadge status={row.status} />
      </div>
      <p className="text-muted-foreground mt-1 text-xs">
        {t('stocktakes.startedAt', { date: formatDate(row.started_at) })}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <SummaryTile label={t('stocktakes.itemCount')} value={row.item_count} />
        <SummaryTile label={t('stocktakes.discrepancyCount')} value={row.discrepancy_count} />
      </div>
    </button>
  )
}

function ScannedItems({
  detail,
  itemsById,
}: {
  detail: StocktakeDetail | undefined
  itemsById: Map<string, ItemRead>
}) {
  const t = useTranslations()
  const rows = detail?.items ?? []

  if (rows.length === 0) {
    return (
      <div className="text-muted-foreground rounded-md border border-dashed p-4 text-sm">
        {t('stocktakes.noScans')}
      </div>
    )
  }

  const groups = [
    {
      key: 'matched',
      label: t('stocktakes.groups.matched', {
        count: rows.filter((row) => rowDelta(row) === 0).length,
      }),
      rows: rows.filter((row) => rowDelta(row) === 0),
    },
    {
      key: 'missing',
      label: t('stocktakes.groups.missing', {
        count: rows.filter((row) => rowDelta(row) < 0).length,
      }),
      rows: rows.filter((row) => rowDelta(row) < 0),
    },
    {
      key: 'over',
      label: t('stocktakes.groups.over', {
        count: rows.filter((row) => rowDelta(row) > 0).length,
      }),
      rows: rows.filter((row) => rowDelta(row) > 0),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {groups.map((group) => (
          <Badge key={group.key} variant="outline">{group.label}</Badge>
        ))}
      </div>
      {groups.filter((group) => group.rows.length > 0).map((group) => (
        <section key={group.key} aria-label={group.label} className="space-y-2">
          <h3 className="text-sm font-semibold">{group.label}</h3>
          {group.rows.map((row) => (
            <ScannedItemCard key={row.id} row={row} item={itemsById.get(row.item_id)} />
          ))}
        </section>
      ))}
    </div>
  )
}

export function StocktakesClient() {
  const t = useTranslations()
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const ownerId = useCurrentUser()?.id
  const online = useOnline()
  const [offlineSessions, setOfflineSessions] = useState<OfflineStocktake[]>([])
  const [offlineBusy, setOfflineBusy] = useState(false)
  const [offlineError, setOfflineError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [createHousehold, setCreateHousehold] = useState('')
  const [baseScannedAt, setBaseScannedAt] = useState<string | null>(null)
  const groups = useGroups()
  const [selectedItem, setSelectedItem] = useState<ItemRead | null>(null)
  const [itemSearch, setItemSearch] = useState('')
  const [itemKeyword, setItemKeyword] = useState('')
  const [itemPage, setItemPage] = useState(1)
  const [actualQuantity, setActualQuantity] = useState('')
  const [note, setNote] = useState('')
  const [scanLiveMessage, setScanLiveMessage] = useState('')
  const [completeConfirmOpen, setCompleteConfirmOpen] = useState(false)
  const itemSelectRef = useRef<HTMLSelectElement>(null)
  const itemSearchRef = useRef<HTMLInputElement>(null)

  const stocktakesQuery = useQuery({
    queryKey: ['stocktakes'],
    queryFn: () => listStocktakes(token),
    enabled: token !== null && online,
  })

  const householdId = stocktakesQuery.data?.find((row) => row.id === selectedId)?.household_id ?? null
  const group = useGroup(householdId)
  const householdWriters = group.data?.members.filter((member) => member.role !== 'viewer') ?? []

  const itemQueryPrefix = ['items', 'stocktake-picker', ownerId]
  const itemFilters = {
    page: itemPage,
    perPage: PICKER_PAGE_SIZE,
    sort: 'name_asc',
    ownerScope: householdId ? 'household' : 'mine',
    ...(householdId && { householdId }),
    q: itemKeyword || undefined,
  } as const
  const itemsQuery = useQuery({
    queryKey: [...itemQueryPrefix, itemFilters],
    queryFn: () => listItems(itemFilters, token),
    enabled: token !== null && ownerId !== undefined && online,
  })

  useEffect(() => {
    if (!ownerId) return
    void listOfflineStocktakes(ownerId).then(setOfflineSessions).catch(() => {})
  }, [ownerId])

  const stocktakes = useMemo(() => {
    const live = stocktakesQuery.data ?? []
    return [...live, ...offlineSessions.filter((row) => !live.some((s) => s.id === row.session.id)).map((row) => row.session)]
  }, [stocktakesQuery.data, offlineSessions])

  useEffect(() => {
    if (stocktakes.length === 0) {
      setSelectedId(null)
      return
    }
    if (!selectedId || !stocktakes.some((row) => row.id === selectedId)) {
      setSelectedId(stocktakes[0]?.id ?? null)
    }
  }, [selectedId, stocktakes])

  const detailQuery = useQuery({
    queryKey: ['stocktakes', selectedId],
    queryFn: () => getStocktake(selectedId!, token),
    enabled: token !== null && selectedId !== null && online,
    refetchInterval: householdId && online ? 4000 : false,
  })

  const offlineSession = offlineSessions.find((row) => row.session.id === selectedId)
  const offlineMatches = offlineSession?.catalog.filter((entry) =>
    !itemKeyword || `${entry.name} ${entry.barcode ?? ''}`.toLocaleLowerCase().includes(itemKeyword.toLocaleLowerCase()),
  ) ?? []
  const items = (online ? itemsQuery.data?.items ?? [] : offlineMatches.slice((itemPage - 1) * PICKER_PAGE_SIZE, itemPage * PICKER_PAGE_SIZE).map((entry) => ({ ...entry, owner_id: ownerId })))
    .filter((item) => householdId || item.owner_id === ownerId) as ItemRead[]
  const itemsById = new Map(
    queryClient.getQueriesData<ItemListResponse>({ queryKey: itemQueryPrefix })
      .flatMap(([, page]) => page?.items.map((item) => [item.id, item] as const) ?? []),
  )
  const missingItemIds = (detailQuery.data?.items ?? [])
    .map((row) => row.item_id)
    .filter((id) => !itemsById.has(id))
  const missingItems = useQueries({
    queries: missingItemIds.map((id) => ({
      queryKey: ['items', 'stocktake-recorded', ownerId, id],
      queryFn: () => getItem(id, token),
      enabled: token !== null && ownerId !== undefined && online && !itemsQuery.isPending,
      staleTime: 60_000,
      retry: false,
    })),
  })
  for (const query of missingItems) {
    if (query.data) itemsById.set(query.data.id, query.data)
  }

  const pinnedItem = selectedItem && (householdId ? selectedItem.household_id === householdId : selectedItem.owner_id === ownerId)
    ? selectedItem : null
  const itemId = pinnedItem?.id ?? ''
  const pageCount = Math.max(1, Math.ceil((online ? itemsQuery.data?.total ?? 0 : offlineMatches.length) / PICKER_PAGE_SIZE))
  const selectedStocktake =
    detailQuery.data?.id === selectedId ? detailQuery.data : stocktakes.find((row) => row.id === selectedId) ?? null
  const isOpen = selectedStocktake?.status === 'open'
  const actual = Number(actualQuantity)
  const quantityValid =
    /^\d+$/.test(actualQuantity) && Number.isInteger(actual) && actual <= MAX_STORED_QUANTITY
  const assignedTo = detailQuery.data?.partitions?.find((partition) =>
    partition.location_id === (pinnedItem?.location?.id ?? null),
  )?.assignee_id
  const canScan = isOpen && itemId.length > 0 && quantityValid && (!assignedTo || assignedTo === ownerId)
    && !offlineSession?.counts.some((row) => row.item_id === itemId)

  const clearScan = () => {
    setSelectedItem(null)
    setBaseScannedAt(null)
    setActualQuantity('')
    setNote('')
    setScanLiveMessage('')
  }

  const invalidateStocktakes = () => queryClient.invalidateQueries({ queryKey: ['stocktakes'] })

  const create = useMutation({
    mutationFn: () => createStocktake({ name: name.trim(), ...(createHousehold && { household_id: createHousehold }) }, token),
    onSuccess: (row) => {
      setName('')
      clearScan()
      queryClient.setQueryData<StocktakeRead[]>(['stocktakes'], (rows) => [
        row,
        ...(rows ?? []).filter((session) => session.id !== row.id),
      ])
      setSelectedId(row.id)
      toast.success(t('stocktakes.toast.created'))
      void invalidateStocktakes()
    },
    onError: () => toast.error(t('stocktakes.toast.createFailed')),
  })

  const assign = useMutation({
    mutationFn: (body: { location_id: number | null; assignee_id: string | null }) =>
      assignStocktakePartition(selectedId!, body, token),
    onSuccess: (detail) => queryClient.setQueryData(['stocktakes', detail.id], detail),
    onError: () => toast.error(t('familyPlus.assignmentFailed')),
  })

  const scan = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      const body = {
        item_id: itemId, actual_quantity: actual, note: note.trim() || null,
        ...(householdId && pinnedItem && {
          base_scanned_at: baseScannedAt,
          base_updated_at: pinnedItem.updated_at,
          expected_quantity: pinnedItem.quantity,
        }),
      }
      const queueLocally = async () => {
        if (householdId) throw new Error('household counts require a connection')
        if (!offlineSession) throw new Error('offline preparation required')
        const catalogItem = offlineSession.catalog.find((entry) => entry.id === itemId)
        if (!catalogItem) throw new Error('item missing from offline catalog')
        const next = await recordOfflineCount(offlineSession, {
          ...body, item_name: catalogItem.name, expected_quantity: catalogItem.quantity,
          status: 'pending',
        })
        setOfflineSessions((rows) => rows.map((row) => row.key === next.key ? next : row))
        return true
      }
      if (!online) return queueLocally()
      try {
        await scanStocktakeItem(selectedId!, body, token)
        return false
      } catch (error) {
        if (error instanceof NetworkError) return queueLocally()
        throw error
      }
    },
    onSuccess: async (queued) => {
      clearScan()
      setScanLiveMessage(t('stocktakes.readyForNext'))
      toast.success(queued ? t('stocktakes.offlineSaved') : t('stocktakes.toast.scanned'))
      if (!queued) await invalidateStocktakes()
    },
    onError: async (error) => {
      if (householdId && isApiError(error)) {
        if (error.status === 409) {
          clearScan()
          toast.error(t('familyPlus.countConflict'))
          void itemsQuery.refetch()
          return invalidateStocktakes()
        }
        if (error.status === 403) {
          toast.error(t('familyPlus.assignedElsewhere'))
          return invalidateStocktakes()
        }
      }
      toast.error(!online && !offlineSession ? t('stocktakes.prepareFirst') : t('stocktakes.toast.scanFailed'))
    },
  })

  useEffect(() => {
    if (scanLiveMessage && !scan.isPending) {
      const target = itemSelectRef.current?.disabled
        ? itemSearchRef.current
        : itemSelectRef.current
      target?.focus()
    }
  }, [scanLiveMessage, scan.isPending])

  const complete = useMutation({
    mutationFn: () => completeStocktake(selectedId!, token),
    onSuccess: () => {
      setCompleteConfirmOpen(false)
      toast.success(t('stocktakes.toast.completed'))
      void invalidateStocktakes()
      queryClient.invalidateQueries({ queryKey: ['items'] })
      queryClient.invalidateQueries({ queryKey: ['stats'] })
      queryClient.invalidateQueries({ queryKey: ['inventory-review'] })
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) {
        const detail = (error.body as { detail?: { code?: unknown; item_id?: unknown } } | null)?.detail
        if (typeof detail?.item_id === 'string') {
          const item = itemsById.get(detail.item_id)?.name ?? detail.item_id
          if (detail.code === 'stocktake_item_unavailable') {
            return toast.error(t('stocktakes.toast.itemUnavailable', { item }))
          }
          if (detail.code === 'stocktake_insufficient_quantity') {
            return toast.error(t('stocktakes.toast.insufficientQuantity', { item }))
          }
          if (detail.code === 'stocktake_recount_required') {
            return toast.error(t('stocktakes.toast.recountRequired', { item }))
          }
        }
      }
      toast.error(t('stocktakes.toast.resolveFailed'))
    },
  })

  const cancel = useMutation({
    mutationFn: () => cancelStocktake(selectedId!, token),
    onSuccess: () => {
      toast.success(t('stocktakes.toast.cancelled'))
      void invalidateStocktakes()
    },
    onError: () => toast.error(t('stocktakes.toast.resolveFailed')),
  })

  const sessionBusy = offlineBusy || create.isPending || scan.isPending || complete.isPending || cancel.isPending
  const scanDisabled = !isOpen || sessionBusy || Boolean(householdId && !online)
  const quantityInvalid = actualQuantity.length > 0 && !quantityValid
  const retainedSelection = pinnedItem && !items.some((item) => item.id === pinnedItem.id)

  const openCount = stocktakes.filter((row) => row.status === 'open').length
  const discrepancyTotal = stocktakes.reduce((sum, row) => sum + row.discrepancy_count, 0)
  const scannedTotal = stocktakes.reduce((sum, row) => sum + row.item_count, 0)
  const completionSummary = summarizeRows(detailQuery.data?.items ?? [])
  const hasCompletionDiscrepancies = completionSummary.missing > 0 || completionSummary.over > 0
  const completeDisabled = scanDisabled || !online || Boolean(offlineSession?.counts.length) || !detailQuery.isSuccess || detailQuery.isFetching
  const requestComplete = () => {
    if (completeDisabled) return
    if (hasCompletionDiscrepancies) {
      setCompleteConfirmOpen(true)
      return
    }
    complete.mutate()
  }

  async function prepareOffline() {
    if (!ownerId || !selectedStocktake || !token || !online || householdId) return
    setOfflineBusy(true)
    setOfflineError(null)
    try {
      const row = await prepareOfflineStocktake(ownerId, selectedStocktake, token)
      setOfflineSessions((rows) => [...rows.filter((old) => old.key !== row.key), row])
      toast.success(t('stocktakes.offlinePrepared', { count: row.catalog.length }))
    } catch {
      setOfflineError(t('stocktakes.offlinePrepareFailed'))
    } finally { setOfflineBusy(false) }
  }

  async function syncOffline() {
    if (!offlineSession || !token || !online) return
    setOfflineBusy(true)
    setOfflineError(null)
    try {
      const row = await syncOfflineStocktake(offlineSession, token)
      setOfflineSessions((rows) => rows.map((old) => old.key === row.key ? row : old))
      await invalidateStocktakes()
      if (row.counts.some((count) => count.status === 'conflict')) setOfflineError(t('stocktakes.offlineConflictHint'))
      else if (row.counts.length) setOfflineError(t('stocktakes.offlineSyncFailed'))
      else toast.success(t('stocktakes.offlineSynced'))
    } catch { setOfflineError(t('stocktakes.offlineSyncFailed')) }
    finally { setOfflineBusy(false) }
  }

  async function discardCount(itemId: string) {
    if (!offlineSession) return
    setOfflineBusy(true)
    try {
      const row = await discardOfflineCount(offlineSession, itemId)
      setOfflineSessions((rows) => rows.map((old) => old.key === row.key ? row : old))
      setOfflineError(null)
    } catch { setOfflineError(t('stocktakes.offlineSyncFailed')) }
    finally { setOfflineBusy(false) }
  }

  async function clearSnapshot() {
    if (!offlineSession) return
    setOfflineBusy(true)
    try {
      await removeOfflineStocktake(offlineSession)
      setOfflineSessions((rows) => rows.filter((old) => old.key !== offlineSession.key))
      setOfflineError(null)
    } catch { setOfflineError(t('stocktakes.offlineSyncFailed')) }
    finally { setOfflineBusy(false) }
  }

  return (
    <PageFrame>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-3xl space-y-1">
          <PageTitle>{t('stocktakes.title')}</PageTitle>
          <p className="text-muted-foreground text-sm">{t('stocktakes.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-x-3 *:grow rounded-lg border bg-card px-3 py-2 lg:min-w-[26rem]">
          <SummaryTile label={t('stocktakes.openSessions')} value={openCount} />
          <SummaryTile label={t('stocktakes.scannedItems')} value={scannedTotal} />
          <SummaryTile label={t('stocktakes.discrepancies')} value={discrepancyTotal} />
        </div>
      </div>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 [&>div:first-child]:max-w-prose" aria-label={t('stocktakes.offlineTitle')}>
        <div>
          <h2 className="font-semibold">{t('stocktakes.offlineTitle')}</h2>
          <p className="text-muted-foreground text-sm">{t(householdId ? 'familyPlus.sharedOnline' : 'stocktakes.offlineDescription')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{online ? t('stocktakes.online') : t('stocktakes.offline')}</Badge>
          {!householdId ? (
            <Button type="button" variant="outline" disabled={!online || !isOpen || sessionBusy || Boolean(offlineSession?.counts.length)} onClick={() => void prepareOffline()}>
              {t('stocktakes.prepareOffline')}
            </Button>
          ) : null}
          {offlineSession && !offlineSession.counts.length ? <Button type="button" variant="ghost" disabled={sessionBusy} onClick={() => void clearSnapshot()}>{t("stocktakes.clearSnapshot")}</Button> : null}
          {offlineSession?.counts.length ? <Button type="button" disabled={!online || sessionBusy} onClick={() => void syncOffline()}>{t('stocktakes.syncOffline', { count: offlineSession.counts.length })}</Button> : null}
        </div>
        {offlineSession ? <p className="text-muted-foreground text-xs">{t('stocktakes.preparedAt', { date: formatDate(offlineSession.prepared_at), count: offlineSession.catalog.length })}</p> : null}
        {offlineError ? <p role="alert" className="text-destructive text-sm">{offlineError}</p> : null}
        {offlineSession?.counts.length ? (
          <ul className="space-y-2">
            {offlineSession.counts.map((count) => <li key={count.item_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
              <span className="min-w-0 break-words">{count.item_name}: {count.expected_quantity} → {count.actual_quantity} {count.status === 'conflict' ? `· ${t('stocktakes.offlineConflict')}${count.current_quantity == null ? '' : ` (${count.current_quantity})`}` : `· ${t('stocktakes.offlinePending')}`}</span>
              {count.current_count != null && <span>{t('stocktakes.newerCount', { count: count.current_count })}</span>}
              <Button type="button" variant="ghost" size="sm" disabled={sessionBusy} onClick={() => void discardCount(count.item_id)}>{t('stocktakes.discardOffline')}</Button>
            </li>)}
          </ul>
        ) : null}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.2fr)]">
        <aside className="space-y-4">
          <EditableOnly>
            <section className="rounded-lg border bg-card p-4">
              <div className="flex items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
                </div>
              <div>
                <h2 className="text-base font-semibold">{t('stocktakes.createTitle')}</h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  {t('stocktakes.createDescription')}
                </p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] xl:grid-cols-1">
              <div className="grid gap-2">
                <Label htmlFor="stocktake-name">{t('stocktakes.nameLabel')}</Label>
                <Input
                  id="stocktake-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('stocktakes.namePlaceholder')}
                />
              </div>
                <div className="space-y-1">
                  <Label htmlFor="stocktake-household">{t('familyPlus.countScope')}</Label>
                  <select id="stocktake-household" value={createHousehold}
                    className="block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                    onChange={(event) => setCreateHousehold(event.target.value)}>
                    <option value="">{t('household.private')}</option>
                    {groups.data?.filter((row) => row.my_role !== 'viewer').map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                  </select>
                </div>
                <Button onClick={() => create.mutate()} disabled={!online || !name.trim() || sessionBusy}>
                  {create.isPending ? t('stocktakes.starting') : t('stocktakes.start')}
                </Button>
              </div>
            </section>
          </EditableOnly>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">{t('stocktakes.sessionsTitle')}</h2>
            {stocktakesQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
              </div>
            ) : stocktakes.length === 0 ? (
              <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                {t('stocktakes.emptySessions')}
              </div>
            ) : (
              <div className="space-y-3">
                {stocktakes.map((row) => (
                  <SessionRow
                    key={row.id}
                    row={row}
                    active={row.id === selectedId}
                    disabled={sessionBusy}
                    onSelect={() => {
                      if (row.id !== selectedId) clearScan()
                      setSelectedId(row.id)
                    }}
                  />
                ))}
              </div>
            )}
          </section>
        </aside>

        <main className="space-y-4">
          <section className="rounded-lg border bg-card p-4">
            {selectedStocktake ? (
              <div className="space-y-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold">{selectedStocktake.name}</h2>
                      <StatusBadge status={selectedStocktake.status} />
                    </div>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {t('stocktakes.startedAt', {
                        date: formatDate(selectedStocktake.started_at),
                      })}
                      {selectedStocktake.completed_at
                        ? ` · ${t('stocktakes.completedAt', {
                            date: formatDate(selectedStocktake.completed_at),
                          })}`
                        : ''}
                    </p>
                  </div>
                  <EditableOnly>
                  {selectedStocktake.can_manage !== false ? <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => cancel.mutate()}
                      disabled={scanDisabled || !online || Boolean(offlineSession?.counts.length)}
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      {t('stocktakes.cancel')}
                    </Button>
                    <Button
                      size="sm"
                      onClick={requestComplete}
                      disabled={completeDisabled}
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      {complete.isPending ? t('stocktakes.completing') : t('stocktakes.complete')}
                    </Button>
                    <AlertDialog open={completeConfirmOpen} onOpenChange={setCompleteConfirmOpen}>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="h-5 w-5 text-destructive" aria-hidden="true" />
                            <AlertDialogTitle>{t('stocktakes.confirmCompleteTitle')}</AlertDialogTitle>
                          </div>
                          <AlertDialogDescription>
                            {t('stocktakes.confirmCompleteBody')}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                          {t('stocktakes.confirmCompleteSummary', {
                            matched: completionSummary.matched,
                            missing: completionSummary.missing,
                            over: completionSummary.over,
                            totalDelta: formatDelta(completionSummary.totalDelta),
                          })}
                        </p>
                        <AlertDialogFooter>
                          <AlertDialogCancel disabled={complete.isPending}>
                            {t('stocktakes.keepCounting')}
                          </AlertDialogCancel>
                          <AlertDialogAction
                            disabled={completeDisabled}
                            onClick={() => complete.mutate()}
                          >
                            {t('stocktakes.completeAnyway')}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div> : null}
                  </EditableOnly>
                </div>

                {householdId ? (
                  <section aria-labelledby="partition-heading" className="space-y-2 rounded-md border p-3">
                    <h3 id="partition-heading" className="text-sm font-semibold">{t('familyPlus.partitionProgress')}</h3>
                    {detailQuery.isLoading ? <Skeleton className="h-8 w-full" /> : null}
                    {detailQuery.isError ? <p role="alert" className="text-sm text-destructive">{t('familyPlus.progressFailed')}</p> : null}
                    {detailQuery.data?.partitions?.length === 0 ? <p className="text-sm text-muted-foreground">{t('familyPlus.noPartitions')}</p> : null}
                    {detailQuery.data?.partitions?.map((partition) => (
                      <div key={partition.location_id ?? 'unlocated'} className="flex flex-wrap items-center justify-between gap-2 border-t py-2">
                        <div>
                          <p className="font-medium">{partition.location_name ?? t('familyPlus.unlocated')}</p>
                          <p className="text-sm tabular-nums text-muted-foreground">{t('familyPlus.progress', { counted: partition.counted, total: partition.total })}</p>
                        </div>
                        {isOpen && selectedStocktake.can_manage && householdWriters.length ? (
                          <select aria-label={t('familyPlus.assignLocation', { name: partition.location_name ?? t('familyPlus.unlocated') })}
                            value={partition.assignee_id ?? ''} disabled={assign.isPending}
                            className="min-h-11 rounded-md border border-input bg-background px-2 text-sm"
                            onChange={(event) => assign.mutate({ location_id: partition.location_id, assignee_id: event.target.value || null })}>
                            <option value="">{t('familyPlus.unassigned')}</option>
                            {householdWriters.map((member) => <option key={member.user_id} value={member.user_id}>{member.username}</option>)}
                            {partition.assignee_id && !householdWriters.some((member) => member.user_id === partition.assignee_id) ?
                              <option value={partition.assignee_id} disabled>{t('familyPlus.assigneeUnavailable')}</option> : null}
                          </select>
                        ) : partition.assignee_id ? (
                          <span className="text-sm">{householdWriters.find((member) => member.user_id === partition.assignee_id)?.username ?? t('familyPlus.assigneeUnavailable')}</span>
                        ) : null}
                      </div>
                    ))}
                  </section>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-3">
                  <SummaryTile label={t('stocktakes.itemCount')} value={selectedStocktake.item_count} />
                  <SummaryTile
                    label={t('stocktakes.discrepancyCount')}
                    value={selectedStocktake.discrepancy_count}
                  />
                  <SummaryTile
                    label={t('stocktakes.statusLabel')}
                    value={t(`stocktakes.status.${selectedStocktake.status}`)}
                  />
                </div>
              </div>
            ) : (
              <div className="text-muted-foreground rounded-md border border-dashed p-4 text-sm">
                {t('stocktakes.selectSession')}
              </div>
            )}
          </section>

          <EditableOnly>
            <section className="rounded-lg border bg-card p-4">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <PackageSearch className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold">{t('stocktakes.scanTitle')}</h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  {t('stocktakes.scanDescription')}
                </p>
              </div>
            </div>

            <form
              className="mt-4 grid gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                const keyword = itemSearch.trim()
                if (itemPage === 1 && itemKeyword === keyword) return
                setItemPage(1)
                setItemKeyword(keyword)
              }}
            >
              <Label htmlFor="stocktake-item-search">{t('stocktakes.itemSearch')}</Label>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <Input
                  id="stocktake-item-search"
                  ref={itemSearchRef}
                  type="search"
                  value={itemSearch}
                  placeholder={t('stocktakes.itemSearchPlaceholder')}
                  onChange={(event) => setItemSearch(event.target.value)}
                  disabled={scanDisabled}
                />
                <Button type="submit" variant="outline" disabled={scanDisabled}>
                  {t('stocktakes.search')}
                </Button>
              </div>
            </form>

            {isOpen ? (
              <div className="mt-3 space-y-2">
                <p role="status" className="text-muted-foreground text-sm tabular-nums">
                  {!online && !offlineSession
                    ? t('stocktakes.prepareFirst')
                    : !online
                      ? items.length === 0 ? t('stocktakes.noItems') : t('stocktakes.itemPage', { page: itemPage, total: pageCount })
                    : itemsQuery.isError
                    ? t('stocktakes.itemsLoadFailed')
                    : itemsQuery.isPending
                      ? t('stocktakes.itemsLoading')
                      : items.length === 0
                        ? t('stocktakes.noItems')
                        : t('stocktakes.itemPage', { page: itemPage, total: pageCount })}
                </p>
                {online && itemsQuery.isError ? (
                  <Button type="button" variant="outline" onClick={() => void itemsQuery.refetch()} disabled={scanDisabled || itemsQuery.isFetching}>
                    {t('stocktakes.retryItems')}
                  </Button>
                ) : null}
                {itemPage > 1 || pageCount > 1 ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setItemPage(itemPage - 1)}
                      disabled={scanDisabled || itemPage <= 1}
                    >
                      {t('stocktakes.previousItems')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setItemPage(itemPage + 1)}
                      disabled={scanDisabled || itemPage >= pageCount}
                    >
                      {t('stocktakes.nextItems')}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            <form
              className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]"
              onSubmit={(event) => {
                event.preventDefault()
                if (canScan && !scanDisabled) scan.mutate()
              }}
            >
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="stocktake-item">{t('stocktakes.itemLabel')}</Label>
                <select
                  id="stocktake-item"
                  ref={itemSelectRef}
                  value={itemId}
                  onChange={(event) => {
                    const nextId = event.target.value
                    clearScan()
                    setSelectedItem(items.find((item) => item.id === nextId) ?? null)
                    setBaseScannedAt(detailQuery.data?.items.find((row) => row.item_id === nextId)?.scanned_at ?? null)
                  }}
                  className="h-11 min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={scanDisabled || (items.length === 0 && !pinnedItem)}
                >
                  <option value="">{t('stocktakes.itemPlaceholder')}</option>
                  {retainedSelection ? (
                    <option value={pinnedItem.id}>{itemLabel(pinnedItem)}</option>
                  ) : null}
                  {items.map((item) => (
                    <option key={item.id} value={item.id} disabled={Boolean(detailQuery.data?.partitions?.some(
                      (partition) => partition.location_id === (item.location?.id ?? null) &&
                        partition.assignee_id && partition.assignee_id !== ownerId,
                    ))}>
                      {itemLabel(item)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="stocktake-actual">{t('stocktakes.actualQuantity')}</Label>
                <Input
                  id="stocktake-actual"
                  className="tabular-nums"
                  inputMode="numeric"
                  min={0}
                  max={MAX_STORED_QUANTITY}
                  step={1}
                  type="number"
                  value={actualQuantity}
                  onChange={(event) => setActualQuantity(event.target.value)}
                  aria-invalid={quantityInvalid}
                  aria-describedby={quantityInvalid ? 'stocktake-quantity-error' : undefined}
                  disabled={scanDisabled}
                />
              </div>
              {quantityInvalid ? (
                <p id="stocktake-quantity-error" className="text-destructive text-sm sm:col-span-2">
                  {t('stocktakes.invalidQuantity', { max: MAX_STORED_QUANTITY })}
                </p>
              ) : null}
              <div className="grid gap-2 sm:col-span-2">
                <Label htmlFor="stocktake-note">{t('stocktakes.noteLabel')}</Label>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <Input
                    id="stocktake-note"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={t('stocktakes.notePlaceholder')}
                    disabled={scanDisabled}
                  />
                  <Button type="submit" disabled={!canScan || scanDisabled}>
                    {scan.isPending ? t('stocktakes.recording') : t('stocktakes.recordCount')}
                  </Button>
                </div>
              </div>
            </form>
            <p aria-live="polite" className="sr-only">{scanLiveMessage}</p>
            </section>
          </EditableOnly>

          <section className="rounded-lg border bg-card p-4">
            <h2 className="text-base font-semibold">{t('stocktakes.scannedTitle')}</h2>
            <div className="mt-4">
              {detailQuery.isError ? (
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <p role="alert" className="text-destructive text-sm">{t('stocktakes.detailLoadFailed')}</p>
                  <Button type="button" variant="outline" disabled={detailQuery.isFetching} onClick={() => void detailQuery.refetch()}>
                    {t('stocktakes.retryDetail')}
                  </Button>
                </div>
              ) : null}
              {detailQuery.isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-24 w-full" />
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : detailQuery.data || !detailQuery.isError ? (
                <ScannedItems detail={detailQuery.data} itemsById={itemsById} />
              ) : null}
            </div>
          </section>
        </main>
      </div>
    </PageFrame>
  )
}
