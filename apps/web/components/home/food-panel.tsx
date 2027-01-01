'use client'

import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useFormatter, useLocale, useTranslations } from 'next-intl'
import { useId, useState } from 'react'

import { BlockError, BlockLoading } from '@/components/common/block-state'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { listFoodOverview, type FoodStock } from '@/lib/api/food'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatCurrency } from '@/lib/format/currency'
import { formatDate } from '@/lib/format/date'
import { usePreferences } from '@/lib/preferences/use-preferences'

export function FoodPartList({ rows, showItem = false }: { rows: FoodStock[]; showItem?: boolean }) {
  const t = useTranslations('foodPlus')
  const fmt = useFormatter()
  const locale = useLocale()
  return (
    <ul className="divide-y border-y">
      {rows.map((row) => (
        <li key={`${row.item_id}-${row.opening_id ?? row.batch_id ?? 'stock'}`}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            {showItem && (
              <Link
                href={`/items/${row.item_id}`}
                className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
              >
                {row.item_name}
              </Link>
            )}
            <p className="text-muted-foreground">
              {t(row.opening_id ? 'opened' : 'unopened')}
              {row.storage_zone && ` · ${t(`zones.${row.storage_zone}`)}`}
            </p>
          </div>
          <span className="shrink-0 tabular-nums">
            {fmt.number(row.quantity)}
            {row.unit}
            {row.expiry && (
              <time dateTime={row.expiry}> · {formatDate(row.expiry + 'T12:00:00', locale)}</time>
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function FoodPanel() {
  const t = useTranslations('foodPlus')
  const locale = useLocale()
  const token = useAccessToken()
  const userId = useAuthStore((state) => state.user?.id)
  const preferences = usePreferences()
  const [month, setMonth] = useState(() => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7))
  const id = useId()
  const overview = useQuery({
    queryKey: ['home', 'food', userId, month],
    queryFn: () => listFoodOverview(month, token),
    enabled: !!token,
    placeholderData: (previous, query) => query?.queryKey[2] === userId ? previous : undefined,
  })
  const data = overview.data
  const today = data?.priority.filter((row) => row.expiry === data.today) ?? []
  const soon = data?.priority.filter((row) => row.expiry !== data.today) ?? []
  const currency = preferences.data?.currency ?? 'TWD'
  return (
    <section className="min-w-0 space-y-4" aria-label={t('food')}>
      {!data &&
        (overview.isError ? (
          <BlockError
            error={overview.error}
            retrying={overview.isFetching}
            onRetry={() => void overview.refetch()}
          />
        ) : (
          <BlockLoading rows={4} />
        ))}
      {data && (
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
          <div className="space-y-6">
            <section>
              <h2 className="flex min-h-11 items-center text-base font-semibold">{t('useToday')}</h2>
              {today.length ? (
                <FoodPartList rows={today} showItem />
              ) : (
                <p className="text-sm text-muted-foreground">{t('nothingToday')}</p>
              )}
            </section>
            {!!soon.length && (
              <section>
                <h2 className="flex min-h-11 items-center text-base font-semibold">{t('useSoon')}</h2>
                <FoodPartList rows={soon} showItem />
              </section>
            )}
            {!!data.expired.length && (
              <section>
                <h2 className="flex min-h-11 items-center text-base font-semibold text-destructive">
                  {t('overdue')}
                </h2>
                <FoodPartList rows={data.expired} showItem />
              </section>
            )}
            <section>
              <h2 className="flex min-h-11 items-center text-base font-semibold">{t('recipes')}</h2>
              {data.recipes.length === 0 ? <p className="text-sm text-muted-foreground">{t('noRecipes')}</p> : (
                <ul className="divide-y border-y">
                  {data.recipes.map((recipe) => (
                    <li key={recipe.key} className="space-y-1 py-2 text-sm">
                      <p className="font-medium">{t(`recipe.${recipe.key}.name`)}</p>
                      <p className="text-muted-foreground">{t(`recipe.${recipe.key}.hint`)}</p>
                      <div className="flex flex-wrap gap-x-4">
                        {recipe.items.map((item) => <Link key={item.id} href={`/items/${item.id}`} className="min-h-11 inline-flex items-center underline-offset-4 hover:underline">{item.name}</Link>)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <section className="space-y-2">
            <h2 className="flex min-h-11 items-center text-base font-semibold">{t('monthlyWaste')}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor={`${id}-month`}>{t('month')}</Label>
              <Input id={`${id}-month`} type="month" value={month}
                onChange={(event) => { if (event.target.value) setMonth(event.target.value) }} className="w-auto min-h-11" />
            </div>
            {overview.isPlaceholderData && <BlockLoading rows={1} />}
            {data.total_known_cost != null && (
              <p className="text-sm tabular-nums">{t('knownCost', { amount: formatCurrency(data.total_known_cost, currency, locale) })}</p>
            )}
            {data.waste.length === 0 ? <p className="text-sm text-muted-foreground">{t('noWaste')}</p> : (
              <ul className="divide-y border-y">
                {data.waste.map((line) => (
                  <li key={`${line.item_id}-${line.reason}`} className="flex flex-wrap justify-between gap-x-4 py-2 text-sm">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <Link
                        href={`/items/${line.item_id}`}
                        className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
                      >
                        {line.item_name}
                      </Link>
                      <p className="text-muted-foreground">{t(`wasteReasons.${line.reason}`)}</p>
                    </div>
                    <span className="tabular-nums">
                      {line.quantity}
                      {line.unit}
                      {line.cost != null && ` · ${formatCurrency(line.cost, currency, locale)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </section>
  )
}
