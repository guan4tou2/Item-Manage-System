'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { listItems } from '@/lib/api/items'
import { formatDateTime } from '@/lib/format/date'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useOnline } from '@/lib/offline/runtime'

type Snapshot = {
  saved: string
  items: {
    id: string
    name: string
    quantity: number
    unit: string
    barcode: string
    location: string
  }[]
}

export function OfflineLookup({ fallback = false }: { fallback?: boolean }) {
  const owner = useAuthStore((s) => s.user?.id)
  return owner ? <Lookup key={owner} owner={owner} fallback={fallback} /> : null
}

function Lookup({ owner, fallback }: { owner: string; fallback: boolean }) {
  const t = useTranslations('home')
  const locale = useLocale()
  const online = useOnline()
  const key = 'ims-lookup:' + owner
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [term, setTerm] = useState('')
  useEffect(() => {
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (Array.isArray(value?.items)) setSnapshot(value)
    } catch {
      setError(true)
    }
  }, [key])
  async function save() {
    setBusy(true)
    setError(false)
    try {
      const items: Snapshot['items'] = []
      for (let page = 1; ; page++) {
        const auth = useAuthStore.getState()
        if (auth.user?.id !== owner) return
        const result = await listItems({ ownerScope: 'mine', page, perPage: 100 }, auth.accessToken)
        for (const item of result.items) {
          if (item.owner_id === owner)
            items.push({
              id: item.id,
              name: item.name,
              quantity: item.quantity,
              unit: item.unit ?? '',
              barcode: item.barcode ?? '',
              location: item.location?.path ?? '',
            })
        }
        if (page * 100 >= result.total) break
      }
      if (useAuthStore.getState().user?.id !== owner) return
      const data = { saved: new Date().toISOString(), items }
      localStorage.setItem(key, JSON.stringify(data))
      setSnapshot(data)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const needle = term.trim().toLowerCase()
  const matches =
    snapshot?.items.filter((i) =>
      [i.name, i.barcode, i.location].some((s) => s.toLowerCase().includes(needle)),
    ) ?? []
  if (fallback && !snapshot) return null
  return (
    <section className="w-full min-w-0 space-y-3 text-left" aria-label={t('lookup')}>
      <h2 className="flex min-h-11 items-center text-base font-semibold">{t('lookup')}</h2>
      <p className="text-sm text-muted-foreground">{t('lookupHint')}</p>
      {snapshot && (
        <>
          <p className="text-sm">
            {t('updated', {
              date: formatDateTime(snapshot.saved, locale),
              count: snapshot.items.length,
            })}
          </p>
          <Input
            type="search"
            aria-label={t('locationSearch')}
            placeholder={t('locationSearch')}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          <ul className="max-h-64 divide-y overflow-y-auto border-y text-sm" hidden={!matches.length}>
            {matches.map((i) => (
              <li key={i.id} className="py-2 [overflow-wrap:anywhere]">
                <span className="font-medium">{i.name}</span>
                {' · '}
                <span className="tabular-nums">
                  {i.quantity}
                  {i.unit}
                </span>
                <p className="text-muted-foreground">
                  {i.location || t('noLocation')} {i.barcode}
                </p>
              </li>
            ))}
          </ul>
          {!matches.length && (
            <p role="status" className="text-sm text-muted-foreground">
              {t('noMatch')}
            </p>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!fallback && (
          <Button variant="outline" disabled={!online || busy} aria-busy={busy} onClick={save}>
            {t('download')}
          </Button>
        )}
        {snapshot && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              try {
                localStorage.removeItem(key)
                setSnapshot(null)
                setError(false)
              } catch {
                setError(true)
              }
            }}
          >
            {t('remove')}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t('offlineError')}
        </p>
      )}
    </section>
  )
}
