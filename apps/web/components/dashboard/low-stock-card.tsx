'use client'

import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'

import { BlockError, BlockLoading } from '@/components/common/block-state'
import { useLowStock } from '@/lib/hooks/use-stats'
import { cn } from '@/lib/utils'

import { DashboardSection, rowLink, sectionLink } from './section'

/** 低於安全庫存的自有物品；沒有時整個區塊不出現（DESIGN.md §2.1）。 */
export function LowStockCard() {
  const t = useTranslations()
  const fmt = useFormatter()
  const query = useLowStock(5)
  if (query.data?.length === 0) return null
  return (
    <DashboardSection
      title={t('dashboard.lowStock.title')}
      action={
        query.data ? (
          <Link href="/shopping" className={sectionLink}>
            {t('shopping.reviewRestock')}
          </Link>
        ) : null
      }
    >
      {query.data ? (
        <ul className="divide-y border-y">
          {query.data.map((row) => (
            <li key={row.item_id}>
              <Link href={`/items/${row.item_id}`} className={cn(rowLink, 'flex-wrap gap-y-0.5')}>
                {/* 數量很長或放大文字時，數量整組換到下一行，不把頁面撐寬 */}
                <span className="min-w-0 flex-1 basis-32 font-medium [overflow-wrap:anywhere]">{row.name}</span>
                <span className="ml-auto flex flex-wrap items-baseline justify-end gap-x-3 tabular-nums">
                  <span className="text-muted-foreground">
                    {t('dashboard.lowStock.onHand', {
                      quantity: fmt.number(row.quantity),
                      minimum: fmt.number(row.min_quantity),
                    })}
                  </span>
                  <span className="min-w-12 text-right font-medium text-destructive">
                    {t('dashboard.lowStock.shortBy', { count: fmt.number(row.deficit) })}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : query.isError ? (
        <BlockError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <BlockLoading rows={2} />
      )}
    </DashboardSection>
  )
}
