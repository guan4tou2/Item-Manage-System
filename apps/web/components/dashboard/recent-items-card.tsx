'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import type { RecentItem } from '@/lib/api/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

interface Props {
  items: RecentItem[]
  loading?: boolean
  error?: boolean
  onRetry?: () => void
}

export function RecentItemsCard({ items, loading, error, onRetry }: Props) {
  const t = useTranslations()
  return (
    <Card className="min-w-0 shadow-none">
      <CardHeader className="space-y-0 flex flex-row flex-wrap items-center justify-between gap-2 p-4 pb-2">
        <CardTitle className="text-base">{t('dashboard.recent.title')}</CardTitle>
        <Button asChild variant="link" className="px-0">
          <Link href="/items">{t('dashboard.recent.viewAll')}</Link>
        </Button>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        {loading ? (
          <p role="status">{t('home.loading')}</p>
        ) : error ? (
          <div>
            <p role="alert">{t('home.error')}</p>
            <Button variant="outline" onClick={onRetry}>
              {t('home.retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('dashboard.recent.empty')}</p>
        ) : (
          <ul className="divide-y">
            {items.map((item) => (
              <li key={item.id} className="min-w-0">
                <Link
                  href={`/items/${item.id}` as never}
                  className="flex min-h-11 min-w-0 items-center py-2 [overflow-wrap:anywhere] hover:underline"
                >
                  {item.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
