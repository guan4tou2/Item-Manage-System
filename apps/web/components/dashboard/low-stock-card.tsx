'use client'

import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'

import type { LowStockItem } from '@/lib/api/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

interface Props {
  items: LowStockItem[]
  loading?: boolean
}

export function LowStockCard({ items, loading }: Props) {
  const t = useTranslations()
  const fmt = useFormatter()
  return (
    <Card className="min-w-0 rounded-none border-0 bg-transparent shadow-none">
      <CardHeader className="space-y-0 min-h-14 flex-row flex-wrap items-center justify-between gap-x-2 px-4 pt-2 pb-1">
        <CardTitle className="text-base">
          <h2>{t('dashboard.lowStock.title')}</h2>
        </CardTitle>
        {!loading && items.length > 0 ? (
          <Button asChild variant="link" className="h-auto min-h-11 px-0 whitespace-normal">
            <Link href={{ pathname: '/shopping' }}>{t('shopping.reviewRestock')}</Link>
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="px-4 pb-3">
        {loading ? (
          <div role="status" className="flex min-h-11 items-center text-sm text-muted-foreground">
            {t('dashboard.lowStock.loading')}
          </div>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('dashboard.lowStock.empty')}</p>
        ) : (
          <ul className="divide-y">
            {items.map((row) => (
              <li key={row.item_id}>
                <Link
                  href={`/items/${row.item_id}`}
                  className="flex min-h-12 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-sm py-2 text-sm tabular-nums hover:bg-muted/60"
                >
                  <span className="min-w-0 flex-[1_1_7rem] font-medium [overflow-wrap:anywhere]">
                    {row.name}
                  </span>
                  <span className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
                    <span className="text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {fmt.number(row.quantity)}
                      </span>{' '}
                      / {fmt.number(row.min_quantity)}
                    </span>
                    <span className="min-w-14 rounded-sm bg-destructive/10 px-2 py-1 text-center text-xs font-semibold text-badge-expired dark:text-foreground">
                      {t('dashboard.lowStock.shortBy', { count: fmt.number(row.deficit) })}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
