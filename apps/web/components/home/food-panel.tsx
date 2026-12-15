'use client'

import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useFormatter, useLocale, useTranslations } from 'next-intl'
import { useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { listFoodOverview, type FoodStock } from '@/lib/api/food'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatCurrency } from '@/lib/format/currency'
import { usePreferences } from '@/lib/preferences/use-preferences'

export function FoodPartList({ rows, showItem = false }: { rows: FoodStock[]; showItem?: boolean }) {
  const t = useTranslations('foodPlus')
  const fmt = useFormatter()
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={`${row.item_id}-${row.opening_id ?? row.batch_id ?? 'stock'}`}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            {showItem && <Link href={`/items/${row.item_id}`} className="font-medium hover:underline">{row.item_name}</Link>}
            <p className="text-muted-foreground">
              {t(row.opening_id ? 'opened' : 'unopened')}
              {row.storage_zone && ` · ${t(`zones.${row.storage_zone}`)}`}
            </p>
          </div>
          <span className="shrink-0 tabular-nums">
            {fmt.number(row.quantity)} {row.unit} {row.expiry && <time dateTime={row.expiry}> · {row.expiry}</time>}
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
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">{t('food')}</h2>
      {!data && overview.isPending && <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p>}
      {overview.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{t('loadFailed')}</p>
          <Button type="button" variant="ghost" onClick={() => void overview.refetch()}>{t('retry')}</Button>
        </div>
      )}
      {data && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <section>
              <h3 className="text-sm font-medium">{t('useToday')}</h3>
              {today.length ? <FoodPartList rows={today} showItem /> : <p className="text-sm text-muted-foreground">{t('nothingToday')}</p>}
            </section>
            {!!soon.length && <section><h3 className="text-sm font-medium">{t('useSoon')}</h3><FoodPartList rows={soon} showItem /></section>}
            {!!data.expired.length && <section><h3 className="text-sm font-medium text-destructive">{t('overdue')}</h3><FoodPartList rows={data.expired} showItem /></section>}
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{t('recipes')}</h3>
              {data.recipes.length === 0 ? <p className="text-sm text-muted-foreground">{t('noRecipes')}</p> : (
                <ul className="divide-y">
                  {data.recipes.map((recipe) => (
                    <li key={recipe.key} className="space-y-1 py-2 text-sm">
                      <p className="font-medium">{t(`recipe.${recipe.key}.name`)}</p>
                      <p>{t(`recipe.${recipe.key}.hint`)}</p>
                      <div className="flex flex-wrap gap-x-3 text-muted-foreground">
                        {recipe.items.map((item) => <Link key={item.id} href={`/items/${item.id}`} className="min-h-11 inline-flex items-center underline-offset-4 hover:underline">{item.name}</Link>)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">{t('monthlyWaste')}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor={`${id}-month`}>{t('month')}</Label>
              <Input id={`${id}-month`} type="month" value={month}
                onChange={(event) => { if (event.target.value) setMonth(event.target.value) }} className="w-auto min-h-11" />
            </div>
            {overview.isPlaceholderData && <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p>}
            {data.total_known_cost != null && (
              <p className="text-sm tabular-nums">{t('knownCost', { amount: formatCurrency(data.total_known_cost, currency, locale) })}</p>
            )}
            {data.waste.length === 0 ? <p className="text-sm text-muted-foreground">{t('noWaste')}</p> : (
              <ul className="divide-y">
                {data.waste.map((line) => (
                  <li key={`${line.item_id}-${line.reason}`} className="flex flex-wrap justify-between gap-x-4 py-2 text-sm">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <Link href={`/items/${line.item_id}`} className="font-medium hover:underline">{line.item_name}</Link>
                      <p className="text-muted-foreground">{t(`wasteReasons.${line.reason}`)}</p>
                    </div>
                    <span className="tabular-nums">
                      {line.quantity} {line.unit} {line.cost != null && `· ${formatCurrency(line.cost, currency, locale)}`}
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
