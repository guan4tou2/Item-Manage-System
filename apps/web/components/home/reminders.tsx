'use client'

import type { components } from '@ims/api-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'

import { BlockError, BlockLoading } from '@/components/common/block-state'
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
import { ApiError, apiFetch } from '@/lib/api/client'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { listHouseholdAssignees, listItemFood, type FoodStock } from '@/lib/api/food'
import { formatDate } from '@/lib/format/date'
import { UseSupply } from './use-supply'
import { FoodPartList } from './food-panel'

type Row = components['schemas']['Record']
const kinds = ['opened', 'maintenance', 'warranty', 'away', 'missing', 'storage'] as const
const selectStyle =
  'block min-h-11 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm'

function localDay() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
}

function NewReminder({ itemId, food }: { itemId: string; food: FoodStock[] }) {
  const t = useTranslations('home')
  const tf = useTranslations('foodPlus')
  const token = useAccessToken()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<Row['kind']>('opened')
  const [opened, setOpened] = useState(localDay)
  const [days, setDays] = useState('')
  const user = useAuthStore((s) => s.user?.id)
  const assignees = useQuery({
    queryKey: ['home', 'assignees', user, itemId],
    queryFn: () => listHouseholdAssignees(itemId, token),
    enabled: open && !!token,
  })
  const batchChoices = new Map<string, FoodStock>()
  for (const row of food) {
    if (row.batch_id && (kind === 'storage' || !row.opening_id) && !batchChoices.has(row.batch_id)) {
      batchChoices.set(row.batch_id, row)
    }
  }
  const batchStock = kind === 'opened' || kind === 'storage'
  const tracked = food.some((row) => row.batch_id !== null)
  const date = new Date(opened)
  date.setUTCDate(date.getUTCDate() + Number(days))
  const until = days && Number.isFinite(date.valueOf()) ? date.toISOString().slice(0, 10) : ''
  const create = useMutation({
    mutationFn: (data: FormData) =>
      apiFetch('/home/items/' + itemId, {
        accessToken: token,
        method: 'POST',
        body: JSON.stringify({
          kind,
          note: String(data.get('note') ?? '').trim(),
          due_on: kind === 'opened' ? until : kind === 'storage' ? localDay() : data.get('due'),
          opened_on: kind === 'opened' ? opened : null,
          batch_id: data.get('batch') || null,
          opening_quantity: kind === 'opened' ? Number(data.get('quantity')) : null,
          storage_zone: kind === 'storage' ? data.get('storage') : null,
          assignee_id: data.get('assignee') || null,
          interval_days: data.get('interval') ? Number(data.get('interval')) : null,
        }),
      }),
    onSuccess: () => {
      setOpen(false)
      setDays('')
      setOpened(localDay())
      toast.success(t('done'))
      return qc.invalidateQueries({ queryKey: ['home'] })
    },
    onError: (error) => {
      const reason = error instanceof ApiError ? (error.body as { detail?: string })?.detail : null
      toast.error(
        t(
          reason === 'already_away'
            ? 'awayError'
            : reason === 'out_of_stock'
              ? 'stockError'
              : 'failed',
        ),
      )
    },
  })
  return (
    <>
      <Button
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        disabled={create.isPending}
      >
        {t('add')}
      </Button>
      {open && (
        <form
          className="space-y-3 border-t pt-3 text-sm"
          onSubmit={(event) => {
            event.preventDefault()
            create.mutate(new FormData(event.currentTarget))
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              {t('kind')}
              <select
                className={selectStyle}
                value={kind}
                onChange={(e) => setKind(e.target.value as Row['kind'])}
              >
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {k === 'storage' ? tf('storageMove') : t(k)}
                  </option>
                ))}
              </select>
            </label>
            {kind === 'opened' ? (
              <>
                <label className="space-y-1 min-w-0">
                  {t('openedOn')}
                  <Input
                    type="date"
                    required
                    value={opened}
                    max={localDay()}
                    onChange={(e) => setOpened(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  {t('days')}
                  <Input
                    type="number"
                    required
                    min={1}
                    max={3650}
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  {tf('openingQuantity')}
                  <Input name="quantity" type="number" required min={1} max={2147483647} defaultValue={1} />
                </label>
                <output className="self-end py-3 tabular-nums">
                  {t('date')} · {until || '—'}
                </output>
              </>
            ) : kind === 'storage' ? (
              <label className="space-y-1">
                {tf('storage')}
                <select name="storage" className={selectStyle}>
                  {(['ambient', 'chilled', 'frozen'] as const).map((zone) => (
                    <option key={zone} value={zone}>{tf(`zones.${zone}`)}</option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="space-y-1 min-w-0">
                {t('date')}
                <Input name="due" type="date" required defaultValue={localDay()} />
              </label>
            )}
            {batchStock && tracked && (
              <label className="space-y-1">
                {tf('batch')}
                <select name="batch" className={selectStyle} required defaultValue="">
                  <option value="" disabled>{tf('selectBatch')}</option>
                  {[...batchChoices].map(([id, batch]) => (
                    <option key={id} value={id}>{tf('batchOption', { date: batch.expiry ?? tf('noExpiry'), id: id.slice(0, 6) })}</option>
                  ))}
                </select>
              </label>
            )}
            {kind !== 'storage' && assignees.data && (
              <label className="space-y-1">
                {tf('assignee')}
                <select name="assignee" className={selectStyle} defaultValue="">
                  <option value="">{tf(kind === 'away' ? 'defaultLastUser' : 'unassigned')}</option>
                  {assignees.data.map((person) => <option key={person.id} value={person.id}>{person.username}</option>)}
                </select>
              </label>
            )}
            {kind === 'maintenance' && (
              <label className="space-y-1">
                {t('interval')}
                <Input type="number" min={1} max={3650} name="interval" />
              </label>
            )}
            <label className="space-y-1 sm:col-span-2">
              {t('note')}
              <Input name="note" maxLength={240} />
            </label>
          </div>
          <Button type="submit" disabled={create.isPending || (batchStock && tracked && batchChoices.size === 0)}>
            {t('save')}
          </Button>
        </form>
      )}
    </>
  )
}

/** 提醒日期只有年月日；固定以當地中午解析，避免跨時區差一天。 */
function day(value: string, locale: string) {
  return formatDate(value + 'T12:00:00', locale)
}

export function Reminders({
  itemId,
  editable,
  compact = false,
}: {
  itemId?: string
  editable?: boolean
  /** 首頁用：只列七天內到期與待歸位、找不到的提醒，沒有時整個區塊不出現。 */
  compact?: boolean
}) {
  const t = useTranslations('home')
  const tf = useTranslations('foodPlus')
  const living = useTranslations('living')
  const locale = useLocale()
  const describe = useApiErrorMessage()
  const token = useAccessToken()
  const user = useAuthStore((s) => s.user?.id)
  const qc = useQueryClient()
  const [filter, setFilter] = useState('')
  const [reportId, setReportId] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Row | null>(null)
  const itemFood = useQuery({
    queryKey: ['home', 'item-food', user, itemId],
    enabled: !!token && !!itemId,
    queryFn: () => listItemFood(itemId!, token),
  })
  const report = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      apiFetch(`/home/records/${id}/report`, {
        accessToken: token,
        method: 'POST',
        body: JSON.stringify({ note }),
      }),
    onSuccess: () => {
      setReportId(null)
      toast.success(tf('reported'))
      return qc.invalidateQueries({ queryKey: ['home'] })
    },
    onError: (error) => toast.error(describe(error, t('failed'))),
  })
  const query = useQuery<Row[]>({
    queryKey: ['home', user, itemId],
    enabled: !!token,
    queryFn: async () =>
      (
        await apiFetch('/home/records' + (itemId ? '?item_id=' + itemId : ''), {
          accessToken: token,
        })
      ).json(),
    refetchInterval: 60000,
  })
  const resolve = useMutation({
    mutationFn: (path: string) =>
      apiFetch('/home/records/' + path, { accessToken: token, method: 'POST' }),
    onSuccess: () => toast.success(t('done')),
    onError: (error) => toast.error(describe(error, t('failed'))),
    onSettled: () => qc.invalidateQueries({ queryKey: ['home'] }),
  })
  const active = (query.data ?? []).filter((row) => !row.completed_at)
  const past = (query.data ?? []).filter((row) => row.completed_at)
  const rows = compact
    ? active.filter((r) => r.days_left <= 7 || ['away', 'missing'].includes(r.kind)).slice(0, 4)
    : active.filter((r) => !filter || r.kind === filter)
  const kindLabel = (row: Row) => (row.kind === 'storage' ? tf('storageMove') : t(row.kind))

  if (compact && query.data && rows.length === 0) return null

  return (
    <section
      aria-label={t('reminders')}
      className={
        itemId
          ? 'min-w-0 space-y-3 rounded-lg border bg-card p-4 text-card-foreground'
          : 'min-w-0 space-y-2'
      }
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="text-base font-semibold">{t('reminders')}</h2>
        {compact && (
          <Link
            className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline"
            href="/home"
          >
            {t('all')}
          </Link>
        )}
        {!compact && !itemId && active.length > 0 && (
          <select
            className={selectStyle + ' max-w-44'}
            aria-label={t('filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">{t('allKinds')}</option>
            {kinds
              .filter((k) => k !== 'storage')
              .map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
          </select>
        )}
      </div>
      {query.data === undefined ? (
        query.isError ? (
          <BlockError
            error={query.error}
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <BlockLoading rows={2} />
        )
      ) : rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {itemId ? t('itemEmpty') : t(filter ? 'noRecords' : active.length ? 'noDue' : 'empty')}
        </p>
      ) : (
        <ul className="divide-y border-y">
          {rows.map((row) => (
            <li key={row.id} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <p className="min-w-0 text-sm">
                  {!itemId && (
                    <Link
                      className="inline-flex min-h-11 items-center font-medium [overflow-wrap:anywhere] underline-offset-4 hover:underline"
                      href={`/items/${row.item_id}`}
                    >
                      {row.item_name}
                    </Link>
                  )}
                  <span className={itemId ? 'font-medium' : 'ml-2 text-muted-foreground'}>
                    {kindLabel(row)}
                  </span>
                </p>
                <p
                  className={
                    row.days_left < 0
                      ? 'text-sm font-medium text-destructive tabular-nums'
                      : 'text-sm text-muted-foreground tabular-nums'
                  }
                >
                  {day(row.due_on, locale)} ·{' '}
                  {row.days_left === 0
                    ? t('today')
                    : t(row.days_left < 0 ? 'overdue' : 'soon', { days: Math.abs(row.days_left) })}
                </p>
              </div>
              {!compact && row.opened_on && (
                <p className="text-sm">
                  {t('openedOn')} · {day(row.opened_on, locale)}
                  {row.remaining_quantity != null &&
                    ` · ${tf('openedRemaining', { quantity: row.remaining_quantity })}`}
                </p>
              )}
              {!compact && row.interval_days && (
                <p className="text-sm">{t('every', { days: row.interval_days })}</p>
              )}
              {row.assignee_name && (
                <p className="text-sm">{tf('assignedTo', { name: row.assignee_name })}</p>
              )}
              {!compact && row.last_user_name && (
                <p className="text-sm text-muted-foreground">
                  {tf('lastUsedBy', { name: row.last_user_name })}
                </p>
              )}
              {!compact && row.note && (
                <p className="text-sm [overflow-wrap:anywhere] text-muted-foreground">{row.note}</p>
              )}
              {!compact && row.can_report && (
                <div>
                  <Button
                    variant="outline"
                    disabled={report.isPending}
                    aria-expanded={reportId === row.id}
                    onClick={() => setReportId(reportId === row.id ? null : row.id)}
                  >
                    {tf('report')}
                  </Button>
                  {reportId === row.id && (
                    <form
                      className="flex flex-wrap items-end gap-2 py-2"
                      onSubmit={(event) => {
                        event.preventDefault()
                        report.mutate({
                          id: row.id,
                          note: String(new FormData(event.currentTarget).get('note') ?? ''),
                        })
                      }}
                    >
                      <label className="grow space-y-1 text-sm">
                        {tf('reportNote')}
                        <Input name="note" maxLength={240} />
                      </label>
                      <Button type="submit" disabled={report.isPending}>
                        {tf('submitReport')}
                      </Button>
                    </form>
                  )}
                </div>
              )}
              {!compact && row.can_edit && editable !== false && (
                <div className="flex flex-wrap gap-2 pt-1 pb-1">
                  {row.can_use_supply && <UseSupply record={row} />}
                  {!(row.kind === 'opened' && row.remaining_quantity != null) && (
                    <Button
                      variant="outline"
                      disabled={resolve.isPending}
                      onClick={() => resolve.mutate(row.id + '/complete')}
                    >
                      {row.can_use_supply
                        ? living('normalDone')
                        : t(
                            row.kind === 'away'
                              ? 'returned'
                              : row.kind === 'missing'
                                ? 'found'
                                : 'complete',
                          )}
                    </Button>
                  )}
                  {!['opened', 'warranty', 'storage'].includes(row.kind) && (
                    <Button
                      variant="ghost"
                      disabled={resolve.isPending}
                      onClick={() => resolve.mutate(row.id + '/later')}
                    >
                      {t('later')}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    className="ml-auto text-muted-foreground"
                    disabled={resolve.isPending}
                    onClick={() => setRemoving(row)}
                  >
                    {t('cancel')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!itemFood.data?.length &&
        itemFood.data.some((row) => row.batch_id || row.opening_id || row.storage_zone) && (
          <section className="space-y-1 pt-1">
            <h3 className="text-sm font-medium">{tf('itemStock')}</h3>
            <FoodPartList rows={itemFood.data} />
          </section>
        )}
      {itemId && editable && <NewReminder itemId={itemId} food={itemFood.data ?? []} />}
      {!compact && past.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm">
            {t('history')}（{past.length}）
          </summary>
          <ul className="divide-y border-y text-sm text-muted-foreground">
            {past.map((r) => (
              <li key={r.id} className="py-2 [overflow-wrap:anywhere]">
                <p>
                  {r.completed_at && formatDate(r.completed_at, locale, 'Asia/Taipei')} ·{' '}
                  {r.storage_zone ? tf(`zones.${r.storage_zone}`) : kindLabel(r)}
                  {!itemId && ` · ${r.item_name}`}
                  {r.note && ` · ${r.note}`}
                </p>
                {r.completed_by_name && (
                  <p>
                    {tf('reportedBy', { name: r.completed_by_name })} {r.completion_note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirm')}</AlertDialogTitle>
            <AlertDialogDescription>
              {removing &&
                t('confirmBody', { item: removing.item_name, kind: kindLabel(removing) })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('keep')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => removing && resolve.mutate(removing.id + '/cancel')}
            >
              {t('cancel')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
