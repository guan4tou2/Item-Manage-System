'use client'

import type { components } from '@ims/api-types'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import { useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { apiFetch, isApiError } from '@/lib/api/client'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { useReadOnly } from '@/lib/auth/use-readonly'

const issues = [
  'all',
  'broken_links',
  'quantity_anomaly',
  'duplicate_barcode',
  'missing_location',
  'missing_category',
  'missing_photo',
  'never_counted',
  'stale_count',
] as const
type Issue = (typeof issues)[number]
type Verification = components['schemas']['Verification']
type ReviewItem = components['schemas']['ReviewItem']
type ReviewResponse = components['schemas']['InventoryReviewRead']

function VerificationText({ value, compact = false }: { value: Verification; compact?: boolean }) {
  const t = useTranslations('inventoryReview')
  const fmt = useFormatter()
  if (!value.at || !value.source) return <span>{t('noVerification')}</span>
  const at = fmt.dateTime(new Date(value.at), { dateStyle: 'medium', timeZone: 'Asia/Taipei' })
  return (
    <span>
      {t(`source.${value.source}`, { date: at })}
      {value.state === 'stale' && value.days_since !== null && (
        <span> · {t('daysSince', { days: value.days_since })}</span>
      )}
      {!compact && value.source === 'recorded' && (
        <span className="mt-1 block">{t('recordedHint')}</span>
      )}
      {!compact && value.source === 'offline' && (
        <span className="mt-1 block">{t('offlineHint')}</span>
      )}
    </span>
  )
}

export function LastVerified({ id }: { id: string }) {
  const t = useTranslations('inventoryReview')
  const userId = useAuthStore((state) => state.user?.id)
  const token = useAccessToken()
  const query = useQuery<Verification>({
    queryKey: ['inventory-review', 'verification', userId, id],
    enabled: !!token,
    retry: (failures, error) => !(isApiError(error) && error.status === 404) && failures < 1,
    queryFn: async () =>
      (await apiFetch(`/inventory-review/items/${id}/verification`, { accessToken: token })).json(),
  })
  if (!token || (isApiError(query.error) && query.error.status === 404)) return null
  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      {query.isPending && <span role="status">{t('checking')}</span>}
      {query.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="alert" className="text-destructive">
            {t('verificationFailed')}
          </span>
          <Button type="button" variant="ghost" onClick={() => void query.refetch()}>
            {t('retry')}
          </Button>
        </div>
      )}
      {query.data && <VerificationText value={query.data} />}
    </div>
  )
}

function ReviewRow({ item, readOnly }: { item: ReviewItem; readOnly: boolean }) {
  const t = useTranslations('inventoryReview')
  const fmt = useFormatter()
  const showEdit =
    item.broken_links.length > 0 || item.issues.some((issue) => issue.startsWith('missing_'))
  // The verification line already explains a missing or overdue count.
  const details = item.issues.filter(
    (issue) => issue !== 'never_counted' && issue !== 'stale_count',
  )
  return (
    <li className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:gap-x-5">
      <div className="col-span-2 min-w-0 sm:col-span-1">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2">
          <Link
            href={`/items/${item.id}`}
            className="inline-flex min-h-11 min-w-0 items-center font-medium [overflow-wrap:anywhere] underline-offset-4 hover:underline"
          >
            {item.name}
          </Link>
          <span className="max-w-32 text-right text-sm font-medium tabular-nums">
            {fmt.number(item.quantity)} {item.unit}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          <VerificationText value={item.verification} compact />
        </p>
      </div>
      <div className="space-y-1 min-w-0">
        {details.length > 0 && (
          <ul
            className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground"
            aria-label={t('issueLabel')}
          >
            {details.map((issue) => (
              <li key={issue} className="after:ml-1 after:content-['·'] last:after:content-none">
                <span
                  className={issue.startsWith('missing_') ? '' : 'font-semibold text-foreground'}
                >
                  {t(`issues.${issue}`)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {(item.broken_links.length > 0 ||
          item.quantity_anomalies.length > 0 ||
          (item.issues.includes('duplicate_barcode') && item.barcode)) && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {item.broken_links.length > 0 && (
              <li>
                {t('linksDetail', {
                  fields: fmt.list(
                    item.broken_links.map((key) => t(`links.${key}`)),
                    { type: 'conjunction' },
                  ),
                })}
              </li>
            )}
            {item.quantity_anomalies.map((key) => (
              <li key={key}>{t(`quantities.${key}`)}</li>
            ))}
            {item.issues.includes('duplicate_barcode') && item.barcode && (
              <li className="font-mono break-all">{item.barcode}</li>
            )}
          </ul>
        )}
      </div>
      {!readOnly && (showEdit || item.issues.includes('duplicate_barcode')) && (
        <div className="flex max-w-32 flex-col flex-wrap gap-1 sm:max-w-44 [&_a]:h-auto [&_a]:min-h-11 [&_a]:px-2 [&_a]:whitespace-normal">
          {showEdit && (
            <Button asChild variant="link">
              <Link href={`/items/${item.id}/edit`}>{t('editItem')}</Link>
            </Button>
          )}
          {item.issues.includes('duplicate_barcode') && (
            <Button asChild variant="outline">
              <Link href={`/items/${item.id}#item-consolidation`}>{t('checkDuplicates')}</Link>
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

export function InventoryReview() {
  const t = useTranslations('inventoryReview')
  const userId = useAuthStore((state) => state.user?.id)
  const token = useAccessToken()
  const readOnly = useReadOnly()
  const filterId = useId()
  const staleId = useId()
  const [issue, setIssue] = useState<Issue>('all')
  const [days, setDays] = useState(90)
  const [page, setPage] = useState(1)
  const query = useQuery<ReviewResponse>({
    queryKey: ['inventory-review', userId, issue, days, page],
    enabled: !!token,
    queryFn: async () => {
      const params = new URLSearchParams({ issue, stale_days: String(days), page: String(page) })
      return (await apiFetch(`/inventory-review?${params}`, { accessToken: token })).json()
    },
  })
  const pages = Math.max(1, Math.ceil((query.data?.total ?? 0) / (query.data?.per_page ?? 20)))
  return (
    <section className="space-y-3 min-w-0" aria-labelledby={`${filterId}-heading`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${filterId}-heading`} className="text-base font-semibold">
          {t('title')}
        </h2>
        {!readOnly && (
          <Button asChild variant="outline">
            <Link href="/stocktakes">{t('openStocktakes')}</Link>
          </Button>
        )}
      </div>
      <div className="grid gap-3 rounded-lg bg-muted/60 p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label htmlFor={filterId} className="space-y-1 min-w-0 text-sm">
          {t('filter')}
          <select
            id={filterId}
            className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:text-sm"
            value={issue}
            onChange={(event) => {
              setIssue(event.target.value as Issue)
              setPage(1)
            }}
          >
            {issues.map((key) => (
              <option key={key} value={key}>
                {query.data
                  ? t('optionCount', {
                      label: t(`issues.${key}`),
                      count: query.data.counts[key] ?? 0,
                    })
                  : t(`issues.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={staleId} className="space-y-1 min-w-0 text-sm">
          {t('staleThreshold')}
          <select
            id={staleId}
            className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:text-sm"
            value={days}
            onChange={(event) => {
              setDays(Number(event.target.value))
              setPage(1)
            }}
          >
            {[30, 90, 180, 365].map((value) => (
              <option key={value} value={value}>
                {t('thresholdDays', { days: value })}
              </option>
            ))}
          </select>
        </label>
      </div>
      {query.isPending && (
        <div role="status" className="min-h-32 border-y py-4 text-sm text-muted-foreground">
          <p>{t('checking')}</p>
          <div aria-hidden className="mt-4 h-3 w-2/3 rounded-sm bg-muted" />
          <div aria-hidden className="mt-3 h-3 w-1/3 rounded-sm bg-muted" />
        </div>
      )}
      {query.isError && (
        <div className="flex min-h-32 flex-wrap items-center gap-2 border-y">
          <p role="alert" className="text-sm text-destructive">
            {t('loadFailed')}
          </p>
          <Button type="button" variant="ghost" onClick={() => void query.refetch()}>
            {t('retry')}
          </Button>
        </div>
      )}
      {query.data?.items.length === 0 && (
        <p
          role="status"
          className="flex min-h-32 items-center border-y text-sm text-muted-foreground"
        >
          {t('empty')}
        </p>
      )}
      {!!query.data?.items.length && (
        <ul className="divide-y border-y">
          {query.data.items.map((item) => (
            <ReviewRow key={item.id} item={item} readOnly={readOnly} />
          ))}
        </ul>
      )}
      {query.data && (pages > 1 || page > 1) && (
        <nav className="flex flex-wrap items-center justify-between gap-2" aria-label={t('pages')}>
          <Button
            type="button"
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            {t('previous')}
          </Button>
          <span className="text-sm tabular-nums">{t('page', { page, pages })}</span>
          <Button
            type="button"
            variant="outline"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            {t('next')}
          </Button>
        </nav>
      )}
    </section>
  )
}
