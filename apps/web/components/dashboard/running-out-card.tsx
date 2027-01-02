'use client'

import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'

import { BlockError } from '@/components/common/block-state'
import { listRunningOut } from '@/lib/api/daily-use'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDate } from '@/lib/format/date'
import { formatQuantity } from '@/lib/format/quantity'
import { cn } from '@/lib/utils'

import { DashboardSection, rowLink } from './section'

const SHOWN = 5

/** 依每日用量，兩週內會用完的物品；沒有時整個區塊不出現（DESIGN.md §2.1）。 */
export function RunningOutCard() {
  const t = useTranslations('dailyUse')
  const locale = useLocale()
  const token = useAccessToken()
  const query = useQuery({
    // 數量一變就會跟著 stats 一起重新讀取
    queryKey: ['stats', 'running-out'],
    queryFn: () => listRunningOut(token),
    enabled: token !== null,
  })
  // 多數家庭沒有設定每日用量：讀取中不先佔位，免得標題閃一下又消失
  if (!query.isError && !query.data?.length) return null
  return (
    <DashboardSection title={t('soonTitle')} data-testid="running-out-card">
      {query.data ? (
        <ul className="divide-y border-y">
          {query.data.slice(0, SHOWN).map((row) => (
            <li key={row.item_id}>
              <Link href={`/items/${row.item_id}`} className={cn(rowLink, 'flex-wrap gap-y-0.5')}>
                <span className="min-w-0 flex-1 basis-32 font-medium [overflow-wrap:anywhere]">{row.item_name}</span>
                <span className="ml-auto flex flex-wrap items-baseline justify-end gap-x-3 tabular-nums">
                  <span className="text-muted-foreground [overflow-wrap:anywhere]">
                    {/* 一人一罐時寫誰的會先用完，總量看不出是誰的 */}
                    {row.first_out ?? t('left', { amount: formatQuantity(row.remaining, row.dose_unit, locale) })}
                  </span>
                  <span className={cn('text-right font-medium', row.days_left <= 3 && 'text-warning')}>
                    {row.days_left === 0 ? t('finishedShort') : t('soonDate', { date: formatDate(row.runs_out_on, locale) })}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <BlockError error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />
      )}
    </DashboardSection>
  )
}
