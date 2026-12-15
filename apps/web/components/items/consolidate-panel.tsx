'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getApiErrorDetail, isApiError, NetworkError } from '@/lib/api/client'
import { getConsolidation, getMergeHistory, writeConsolidation, type MergeRecord } from '@/lib/api/consolidate'
import { undoAdjustment } from '@/lib/api/inventory'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { useReadOnly } from '@/lib/auth/use-readonly'
import { useOnline } from '@/lib/offline/runtime'
import { KitchenConverter } from './kitchen-converter'

type Operation = { path: string; method: 'POST' | 'DELETE' | 'PATCH'; body?: Record<string, string | number | null> }

export function ConsolidatePanel({ id }: { id: string }) {
  const t = useTranslations('consolidate')
  const format = useFormatter()
  const token = useAccessToken()
  const user = useAuthStore((state) => state.user?.id)
  const readOnly = useReadOnly()
  const online = useOnline()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [alias, setAlias] = useState('')
  const [candidate, setCandidate] = useState<string | null>(null)
  const [history, setHistory] = useState<string | null>(null)
  const [presetLabel, setPresetLabel] = useState<string | null>(null)
  const [factor, setFactor] = useState<string | null>(null)
  const [baseUnit, setBaseUnit] = useState('')
  const [rescale, setRescale] = useState(false)
  const [portion, setPortion] = useState('0.5')
  const [lastPortion, setLastPortion] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState<Operation | null>(null)
  const writing = useRef(false)
  const details = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (window.location.hash === '#item-consolidation') details.current?.setAttribute('open', '')
  }, [])

  const current = useQuery({
    queryKey: ['consolidate', user, id],
    queryFn: () => getConsolidation(id, token),
    enabled: open && !!token,
  })
  const sourceHistory = useQuery({
    queryKey: ['consolidate', user, id, history],
    queryFn: () => getMergeHistory(id, history!, token),
    enabled: open && !!history && !!token,
  })
  const refresh = async () => {
    await Promise.all(['consolidate', 'items', 'inventory', 'home', 'stats', 'shopping', 'notifications', 'batches', 'living', 'handoff']
      .map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
  }
  const write = useMutation({
    mutationFn: (operation: Operation) => writeConsolidation<MergeRecord | { id: string; quantity: number }>(
      id, operation.path, operation.method, token, operation.body,
    ),
    onSuccess: async (result, operation) => {
      setRetry(null)
      if (operation.path === 'aliases') setAlias('')
      if (operation.path === 'merge') setCandidate(null)
      if (operation.path === 'measure') {
        setPresetLabel(null)
        setFactor(null)
        setBaseUnit('')
        setRescale(false)
      }
      if (operation.path === 'portion' && result && 'quantity' in result) {
        setLastPortion(result.id)
        setMessage(t('adjusted', { quantity: result.quantity }))
      } else {
        setMessage(t('saved'))
      }
      await refresh()
    },
    onError: (err, operation) => {
      const detail = getApiErrorDetail(err)
      if ('request_id' in (operation.body ?? {})) {
        setRetry(err instanceof NetworkError || (isApiError(err) && err.status >= 500) ? operation : null)
      }
      setError(detail && t.has(`errors.${detail}`) ? t(`errors.${detail}`) : t('failed'))
    },
  })
  const undoPortion = useMutation({
    mutationFn: (movementId: string) => undoAdjustment(id, movementId, token),
    onSuccess: async () => {
      setLastPortion(null)
      setMessage(t('saved'))
      await refresh()
    },
    onError: () => setError(t('failed')),
  })
  async function run(operation: Operation) {
    if (!online || readOnly || !token || writing.current) return
    writing.current = true
    setMessage('')
    setError('')
    try { await write.mutateAsync(operation) } catch { /* The matching error stays visible beside the controls. */ }
    finally { writing.current = false }
  }

  const data = current.data
  const locked = !online || !token || readOnly || write.isPending || undoPortion.isPending || retry !== null
  const name = candidate ? data?.candidates.find((entry) => entry.item.id === candidate)?.item.name : undefined
  return (
    <details ref={details} id="item-consolidation"
      onToggle={(event) => setOpen(event.currentTarget.open)} className="space-y-4 rounded-lg border p-4">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">{t('manage')}</summary>
      {open && <>
        {current.isPending && <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p>}
        {current.isError && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-destructive">{t('loadFailed')}</p>
            <Button variant="ghost" onClick={() => void current.refetch()}>{t('retry')}</Button>
          </div>
        )}
        {data && <div className="space-y-4">
          {!online && <p className="text-sm text-muted-foreground">{t('offline')}</p>}
          {data.aliases.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t('aliases')}>
              {data.aliases.map((item) => (
                <li className="flex flex-wrap items-center gap-1 rounded-md border px-2 text-sm" key={item.id}>
                  <span className="max-w-full [overflow-wrap:anywhere]">{item.name}</span>
                  {data.owner && !readOnly && <Button type="button" variant="ghost" disabled={locked}
                    onClick={() => void run({ path: `aliases/${item.id}`, method: 'DELETE' })}>{t('remove')}</Button>}
                </li>
              ))}
            </ul>
          )}
          {data.owner && !readOnly && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
              event.preventDefault()
              if (!locked && alias.trim()) void run({ path: 'aliases', method: 'POST', body: { name: alias.trim() } })
            }}>
              <label className="grow space-y-1 text-sm">
                {t('alias')}
                <Input value={alias} maxLength={120} required disabled={locked} onChange={(event) => setAlias(event.target.value)} />
              </label>
              <Button type="submit" variant="outline" disabled={locked}>{t('addAlias')}</Button>
            </form>
          )}

          {data.measure_factor && data.measure_label && (
            <section className="space-y-2 border-t pt-3">
              <h3 className="text-sm font-medium">{t('portion')}</h3>
              <p className="text-sm text-muted-foreground">{t('equivalence', { label: data.measure_label, factor: data.measure_factor, unit: data.item.unit || t('baseUnit') })}</p>
              {data.can_adjust && !readOnly && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
                event.preventDefault()
                if (locked) return
                const direction = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')
                void run({
                  path: 'portion', method: 'POST',
                  body: { amount: portion, reason: direction === 'restock' ? 'restock' : 'use', request_id: crypto.randomUUID() },
                })
              }}>
                <label className="grow space-y-1 text-sm">
                  {t('portionAmount', { unit: data.measure_label })}
                  <Input value={portion} onChange={(event) => setPortion(event.target.value)} type="number"
                    inputMode="decimal" step="any" min="0.000001" required disabled={locked} />
                </label>
                <Button type="submit" value="use" disabled={locked}>{t('usePortion')}</Button>
                <Button type="submit" variant="outline" value="restock" disabled={locked}>{t('addPortion')}</Button>
                {lastPortion && <Button type="button" variant="ghost" disabled={locked}
                  onClick={() => {
                    setError('')
                    setMessage('')
                    undoPortion.mutate(lastPortion)
                  }}>{t('undoPortion')}</Button>}
              </form>}
            </section>
          )}

          {data.owner && !readOnly && (
            <details className="border-t pt-2">
              <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">{t('configure')}</summary>
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
                event.preventDefault()
                if (!locked) void run({
                  path: 'measure', method: 'PATCH',
                  body: {
                    label: rescale ? data.item.unit : (presetLabel ?? data.measure_label ?? '').trim(),
                    factor: Number(factor ?? data.measure_factor),
                    rescale_to_unit: rescale ? baseUnit.trim() : null,
                  },
                })
              }}>
                <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2">
                  <input type="checkbox" checked={rescale} onChange={(event) => setRescale(event.target.checked)}
                    disabled={locked || !data.item.unit || !!data.measure_factor} />
                  {t('rescale')}
                </label>
                {rescale
                  ? <label className="space-y-1 text-sm">{t('newBase')}<Input required maxLength={32} value={baseUnit} onChange={(event) => setBaseUnit(event.target.value)} /></label>
                  : <label className="space-y-1 text-sm">{t('largerUnit')}<Input required maxLength={32} value={presetLabel ?? data.measure_label ?? ''} onChange={(event) => setPresetLabel(event.target.value)} disabled={locked} /></label>}
                <label className="space-y-1 text-sm">
                  {t('factor')}
                  <Input required type="number" min={2} max={1000000} value={factor ?? data.measure_factor ?? ''} disabled={locked}
                    onChange={(event) => setFactor(event.target.value)} />
                </label>
                <p className="text-sm text-muted-foreground sm:col-span-2">{t(rescale ? 'rescaleHint' : 'measureHint')}</p>
                <Button type="submit" variant="outline" disabled={locked} className="justify-self-start">{t('saveMeasure')}</Button>
              </form>
            </details>
          )}

          {data.candidates.length > 0 && (
            <section className="border-t pt-3">
              <h3 className="text-sm font-medium">{t('duplicates')}</h3>
              <ul className="divide-y">
                {data.candidates.map((entry) => (
                  <li key={entry.item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                    <Link href={`/items/${entry.item.id}`} className="inline-flex min-h-11 items-center break-all font-medium hover:underline">
                      {entry.item.name} · {entry.item.quantity} {entry.item.unit}
                    </Link>
                    {entry.blocked
                      ? <p className="text-muted-foreground">{t.has(`errors.${entry.blocked}`) ? t(`errors.${entry.blocked}`) : t('failed')}</p>
                      : <Button type="button" variant="outline" disabled={locked} onClick={() => setCandidate(entry.item.id)}>{t('reviewMerge')}</Button>}
                  </li>
                ))}
              </ul>
              {candidate && name && (
                <div className="space-y-2 rounded-md border p-3 text-sm">
                  <p>{t('confirmMerge', { source: name, target: data.item.name })}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" disabled={locked} onClick={() => void run({
                      path: 'merge', method: 'POST', body: { source_id: candidate, request_id: crypto.randomUUID() },
                    })}>{t('merge')}</Button>
                    <Button type="button" variant="ghost" disabled={write.isPending || retry !== null} onClick={() => setCandidate(null)}>{t('cancel')}</Button>
                  </div>
                </div>
              )}
            </section>
          )}

          {data.merges.length > 0 && (
            <section className="border-t pt-3">
              <h3 className="text-sm font-medium">{t('merges')}</h3>
              <ul className="divide-y">
                {data.merges.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-center gap-2 py-1 text-sm">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{entry.source_name} · {entry.quantity}</span>
                    <Button type="button" variant="ghost" onClick={() => setHistory(history === entry.id ? null : entry.id)}>{t('history')}</Button>
                    {entry.can_undo && !readOnly && <Button type="button" variant="outline" disabled={locked}
                      onClick={() => void run({ path: `merges/${entry.id}/undo`, method: 'POST' })}>{t('undoMerge')}</Button>}
                    {!entry.can_undo && <span className="text-muted-foreground">{t(entry.reversed_at ? 'reversed' : 'undoUnavailable')}</span>}
                  </li>
                ))}
              </ul>
              {history && (
                <div className="rounded-md border p-3 text-sm">
                  {sourceHistory.isPending && <p role="status">{t('loading')}</p>}
                  {sourceHistory.isError && <Button variant="ghost" onClick={() => void sourceHistory.refetch()}>{t('retry')}</Button>}
                  {sourceHistory.data?.note && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{sourceHistory.data.note}</p>}
                  <ul className="tabular-nums">
                    {sourceHistory.data?.quantity_logs.map((log) => (
                      <li key={log.id}>{format.dateTime(new Date(log.created_at), { dateStyle: 'medium', timeZone: 'Asia/Taipei' })} · {log.old_quantity} → {log.new_quantity}</li>
                    ))}
                  </ul>
                  {!!sourceHistory.data?.versions.length && (
                    <details className="border-t pt-2">
                      <summary className="min-h-11 cursor-pointer py-2 font-medium">{t('versions')}</summary>
                      <ul className="space-y-2">
                        {sourceHistory.data.versions.map((version) => (
                          <li key={version.id} className="rounded-md bg-muted/35 p-2">
                            <p className="tabular-nums">{format.dateTime(new Date(version.created_at), { dateStyle: 'medium', timeZone: 'Asia/Taipei' })}</p>
                            <dl className="grid gap-1 sm:grid-cols-2">
                              {(['name', 'description', 'quantity', 'unit', 'cost', 'notes'] as const).map((field) => {
                                const value = version.snapshot[field]
                                return (typeof value === 'string' || typeof value === 'number') && value !== '' ? (
                                  <div key={field} className="min-w-0 [overflow-wrap:anywhere]">
                                    <dt className="text-muted-foreground">{t(`snapshot.${field}`)}</dt>
                                    <dd className="whitespace-pre-wrap">{value}</dd>
                                  </div>
                                ) : null
                              })}
                            </dl>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </section>
          )}
        </div>}
        {(message || write.isPending || undoPortion.isPending) && <p role="status" className="text-sm text-muted-foreground">{write.isPending || undoPortion.isPending ? t('loading') : message}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {retry && <Button type="button" variant="outline" disabled={write.isPending || !online} onClick={() => void run(retry)}>{t('retry')}</Button>}
        <KitchenConverter />
      </>}
    </details>
  )
}
