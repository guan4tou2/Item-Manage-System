'use client'

import type { components } from '@ims/api-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CalendarPlus } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError, apiFetch } from '@/lib/api/client'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { listHouseholdAssignees, listItemFood, type FoodStock } from '@/lib/api/food'
import {UseSupply} from './use-supply'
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
        <CalendarPlus aria-hidden />
        {t('add')}
      </Button>
      {open && (
        <form
          className="space-y-3 rounded-lg bg-muted/40 p-3 text-sm"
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
              <Input name="note" maxLength={240} placeholder={t('noteHint')} />
            </label>
          </div>
          <p className="text-muted-foreground">{t('hint')}</p>
          <Button type="submit" disabled={create.isPending || (batchStock && tracked && batchChoices.size === 0)}>
            {t('save')}
          </Button>
        </form>
      )}
    </>
  )
}

export function Reminders({
  itemId,
  editable,
  compact = false,
}: {
  itemId?: string
  editable?: boolean
  compact?: boolean
}) {
  const t = useTranslations('home')
  const tf = useTranslations('foodPlus')
  const token = useAccessToken()
  const user = useAuthStore((s) => s.user?.id)
  const qc = useQueryClient()
  const [filter, setFilter] = useState('')
  const [reportId, setReportId] = useState<string | null>(null)
  const itemFood = useQuery({
    queryKey: ['home', 'item-food', user, itemId],
    enabled: !!token && !!itemId,
    queryFn: () => listItemFood(itemId!, token),
  })
  const report = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => apiFetch(`/home/records/${id}/report`, {
      accessToken: token, method: 'POST', body: JSON.stringify({ note }),
    }),
    onSuccess: () => {
      setReportId(null)
      toast.success(tf('reported'))
      return qc.invalidateQueries({ queryKey: ['home'] })
    },
    onError: () => toast.error(t('failed')),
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
    onError: () => toast.error(t('failed')),
    onSettled: () => qc.invalidateQueries({ queryKey: ['home'] }),
  })
  const living=useTranslations('living')
  const active = (query.data ?? []).filter((row) => !row.completed_at)
  const past = (query.data ?? []).filter((row) => row.completed_at)
  const rows = compact
    ? active.filter((r) => r.days_left <= 7 || ['away', 'missing'].includes(r.kind)).slice(0, 4)
    : active.filter((r) => !filter || r.kind === filter)
  return (
    <section className={compact ? 'min-w-0 space-y-1 px-4 pt-1 pb-4 text-card-foreground' : 'min-w-0 space-y-3 rounded-lg border bg-card p-4 text-card-foreground'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          {!compact && <Bell className="size-4 text-primary" aria-hidden />}
          {t('reminders')}
        </h2>
        {compact && (
          <Link
            className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
            href="/home"
          >
            {t('all')} →
          </Link>
        )}
        {!compact && !itemId && (
          <select
            className={selectStyle + ' max-w-44'}
            aria-label={t('filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">{t('allKinds')}</option>
            {kinds.filter((k) => k !== 'storage').map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        )}
      </div>
      {query.isLoading ? (
        <p role="status">{t('loading')}</p>
      ) : query.isError ? (
        <p role="alert">
          {t('error')}{' '}
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t('retry')}
          </Button>
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {compact ? t('noDue') : itemId ? t('hint') : t(filter ? 'noRecords' : active.length ? 'noDue' : 'empty')}
        </p>
      ) : (
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={row.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                {!itemId && (
                  <Link
                    className="inline-flex min-h-11 items-center font-medium [overflow-wrap:anywhere] hover:underline"
                    href={`/items/${row.item_id}`}
                  >
                    {row.item_name}
                  </Link>
                )}
                <span className="text-sm">{row.kind === 'storage' ? tf('storageMove') : t(row.kind)}</span>
                <span
                  className={
                    row.days_left < 0
                      ? 'text-sm font-medium text-destructive'
                      : 'text-sm text-muted-foreground'
                  }
                >
                  {row.due_on} ·{' '}
                  {row.days_left === 0
                    ? t('today')
                    : t(row.days_left < 0 ? 'overdue' : 'soon', { days: Math.abs(row.days_left) })}
                </span>
              </div>
              {!compact && row.opened_on && (
                <p className="text-sm">
                  {t('openedOn')} · {row.opened_on}{row.remaining_quantity != null && ` · ${tf('openedRemaining', { quantity: row.remaining_quantity })}`}
                </p>
              )}
              {!compact && row.interval_days && (
                <p className="text-sm">{t('every', { days: row.interval_days })}</p>
              )}
              {row.assignee_name && <p className="text-sm">{tf('assignedTo', { name: row.assignee_name })}</p>}
              {row.last_user_name && <p className="text-sm text-muted-foreground">{tf('lastUsedBy', { name: row.last_user_name })}</p>}
              {!compact && row.can_report && (
                <div>
                  <Button variant="secondary" disabled={report.isPending}
                    onClick={() => setReportId(reportId === row.id ? null : row.id)}>{tf('report')}</Button>
                  {reportId === row.id && (
                    <form className="flex flex-wrap items-end gap-2 py-2" onSubmit={(event) => {
                      event.preventDefault()
                      report.mutate({ id: row.id, note: String(new FormData(event.currentTarget).get('note') ?? '') })
                    }}>
                      <label className="grow space-y-1 text-sm">
                        {tf('reportNote')}
                        <Input name="note" maxLength={240} />
                      </label>
                      <Button type="submit" disabled={report.isPending}>{tf('submitReport')}</Button>
                    </form>
                  )}
                </div>
              )}
              {row.note && (
                <p className="text-sm [overflow-wrap:anywhere] text-muted-foreground">{row.note}</p>
              )}
              {!compact && row.can_edit && editable !== false && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {row.can_use_supply&&<UseSupply record={row}/>}
                  {!(row.kind === 'opened' && row.remaining_quantity != null) && <Button
                    variant="secondary"
                    disabled={resolve.isPending}
                    onClick={() => resolve.mutate(row.id + '/complete')}
                  >
                    {row.can_use_supply?living('normalDone'):t(
                      row.kind === 'away'
                        ? 'returned'
                        : row.kind === 'missing'
                          ? 'found'
                          : 'complete',
                    )}
                  </Button>}
                  {!['opened', 'warranty', 'storage'].includes(row.kind) && (
                    <Button
                      variant="outline"
                      disabled={resolve.isPending}
                      onClick={() => resolve.mutate(row.id + '/later')}
                    >
                      {t('later')}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    disabled={resolve.isPending}
                    onClick={() => {
                      if (window.confirm(t('confirm'))) resolve.mutate(row.id + '/cancel')
                    }}
                  >
                    {t('cancel')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!itemFood.data?.length && itemFood.data.some((row) => row.batch_id || row.opening_id || row.storage_zone) && (
        <section className="space-y-1 border-t pt-3">
          <h3 className="text-sm font-medium">{tf('itemStock')}</h3>
          <FoodPartList rows={itemFood.data} />
        </section>
      )}
      {itemId && editable && <NewReminder itemId={itemId} food={itemFood.data ?? []} />}
      {past.length > 0 && (
        <details>
          <summary className="cursor-pointer py-3 text-sm">
            {t('history')} ({past.length})
          </summary>
          {past.map((r) => (
            <div key={r.id} className="py-1 text-sm [overflow-wrap:anywhere] text-muted-foreground">
              <p>{r.completed_at && new Date(r.completed_at).toLocaleDateString()} · {r.storage_zone ? tf(`zones.${r.storage_zone}`) : r.kind === 'storage' ? tf('storageMove') : t(r.kind)} {r.note}</p>
              {r.completed_by_name && <p>{tf('reportedBy', { name: r.completed_by_name })} {r.completion_note}</p>}
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
