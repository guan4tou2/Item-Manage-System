'use client'

import { AlertCircle, CheckCircle2, ChevronRight, Clock } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { BlockError, BlockLoading } from '@/components/common/block-state'
import type { ItemRead } from '@/lib/api/items'
import { useItems } from '@/lib/hooks/use-items'
import { cn } from '@/lib/utils'

import { daysFromToday } from '@/lib/format/date'
import { DashboardSection, rowLink } from './section'

const SHOWN = 3

/**
 * 首頁到期區塊（DESIGN.md §3.2、§7.3）：數字、最急的幾件、連到同一份篩選清單。
 * 數字取自物品清單本身（所有看得到的物品，含家人共用），所以和點進去的清單一致。
 */
export function ExpiryCard() {
  const t = useTranslations('dashboard.expiry')
  const expired = useItems({ expiry: 'expired', sort: 'expiry_asc', perPage: SHOWN })
  const expiring = useItems({ expiry: 'expiring_soon', sort: 'expiry_asc', perPage: SHOWN })
  const queries = [expired, expiring]
  const failed = queries.filter((query) => query.data === undefined && query.isError)
  const loading = queries.some((query) => query.data === undefined && !query.isError)

  function dayText(item: ItemRead) {
    if (!item.soonest_expiry) return null
    const days = daysFromToday(item.soonest_expiry)
    if (days < 0) return t('expiredDays', { days: -days })
    return days === 0 ? t('dueToday') : t('daysLeft', { days })
  }

  function group(
    status: 'expired' | 'expiring',
    href: string,
    data: { items: ItemRead[]; total: number },
  ) {
    const Icon = status === 'expired' ? AlertCircle : Clock
    return (
      <li key={status} className="py-1">
        <Link href={href as never} className={rowLink} data-status={status}>
          <span
            className={cn(
              'flex items-center gap-2 font-medium',
              status === 'expired' ? 'text-destructive' : 'text-warning',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            {t(status === 'expired' ? 'expired' : 'expiringSoon')}
          </span>
          <span className="flex shrink-0 items-center gap-1 font-medium tabular-nums">
            {t('count', { count: data.total })}
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </span>
        </Link>
        <ul>
          {data.items.slice(0, SHOWN).map((item) => (
            <li key={item.id}>
              <Link href={`/items/${item.id}`} className={cn(rowLink, 'pl-8')}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{dayText(item)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </li>
    )
  }

  return (
    <DashboardSection title={t('title')} data-testid="expiry-card">
      {failed.length > 0 ? (
        <BlockError
          error={failed[0]?.error}
          retrying={failed.some((query) => query.isFetching)}
          onRetry={() => failed.forEach((query) => void query.refetch())}
        />
      ) : loading || !expired.data || !expiring.data ? (
        <BlockLoading rows={2} />
      ) : expired.data.total === 0 && expiring.data.total === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" data-status="ok">
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
          {t('allGood')}
        </p>
      ) : (
        <ul className="divide-y border-y">
          {expired.data.total > 0 &&
            group('expired', '/items?expiry=expired&sort=expiry_asc', expired.data)}
          {expiring.data.total > 0 &&
            group('expiring', '/items?expiry=expiring_soon&sort=expiry_asc', expiring.data)}
        </ul>
      )}
    </DashboardSection>
  )
}
