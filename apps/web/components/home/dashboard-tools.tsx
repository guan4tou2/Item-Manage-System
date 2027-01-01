'use client'

import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'

import { useItems } from '@/lib/hooks/use-items'

import { HouseholdSearch } from './household-search'

/** 首頁的搜尋與常用物品。新增在標題旁，掃描與採買在導覽列，這裡不重複。 */
export function DashboardTools() {
  const t = useTranslations()
  const fmt = useFormatter()
  const favorites = useItems({ favorite: true, ownerScope: 'mine', perPage: 6 })
  const items = favorites.data?.items ?? []
  return (
    <div className="space-y-2">
      <HouseholdSearch />
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="text-sm text-muted-foreground">{t('home.favorites')}</h2>
          <ul className="contents">
            {items.map((item) => (
              <li key={item.id} className="min-w-0">
                <Link
                  href={`/items/${item.id}`}
                  className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-md bg-muted px-3 text-sm hover:bg-accent"
                >
                  <span className="truncate">{item.name}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {fmt.number(item.quantity)}
                    {item.unit}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
