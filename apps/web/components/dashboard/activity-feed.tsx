'use client'

import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import type { ReactNode } from 'react'

import { BlockError, BlockLoading } from '@/components/common/block-state'
import type { ActivityEntry } from '@/lib/api/stats'
import { useActivity } from '@/lib/hooks/use-stats'

import { formatRelativeTime } from '@/lib/format/date'
import { DashboardSection, rowLink } from './section'

type Sentence = { key: string; values?: Record<string, string | number> }

/**
 * 把一筆活動轉成目錄裡的句子。動作由 `kind` 決定；數量差用 `delta`、借用人用 `detail`
 * （RO-13 之後的 API）。舊版 API 沒有這兩欄時才從 `summary` 取出；其餘英文或代碼一律不顯示。
 */
export function describeActivity(entry: ActivityEntry): Sentence {
  const name = entry.item_name ?? ''
  const rest = name && entry.summary.startsWith(name) ? entry.summary.slice(name.length) : ''
  switch (entry.kind) {
    case 'quantity': {
      const delta = entry.delta ?? Number(/^\s*([+-]?\d+)/.exec(rest)?.[1])
      if (!Number.isFinite(delta) || delta === 0) return { key: 'quantityChanged' }
      return { key: delta > 0 ? 'quantityUp' : 'quantityDown', values: { count: Math.abs(delta) } }
    }
    case 'loan_out': {
      // 舊版 API 的摘要是「lent 物品 to 借用人」，沒填借用人時是 someone。
      const old = /^lent .+ to (.+)$/.exec(entry.summary)?.[1]
      const borrower =
        entry.detail ||
        (/^\s*[（(]([^（）()]+)[）)]\s*$/.exec(rest)?.[1] ?? (old && old !== 'someone' ? old : undefined))
      return borrower ? { key: 'lentTo', values: { borrower } } : { key: 'lent' }
    }
    case 'loan_return':
      return { key: 'returned' }
    default:
      return { key: 'edited' }
  }
}

/** 最近的數量變動、借還與資料變更；沒有紀錄時整個區塊不出現。 */
export function ActivityFeed() {
  const t = useTranslations('dashboard.activity')
  const locale = useLocale()
  const query = useActivity(8)
  if (query.data?.length === 0) return null
  return (
    <DashboardSection title={t('title')}>
      {query.data ? (
        <ul className="divide-y border-y">
          {query.data.map((entry, index) => {
            const sentence = describeActivity(entry)
            const name = entry.item_name ?? t('deletedItem')
            const body = (
              <>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {t.rich(sentence.key, {
                    ...sentence.values,
                    name,
                    item: (chunks: ReactNode) => <span className="font-medium">{chunks}</span>,
                  })}
                </span>
                <time dateTime={entry.at} className="shrink-0 text-xs text-muted-foreground">
                  {formatRelativeTime(entry.at, locale)}
                </time>
              </>
            )
            return (
              <li key={`${entry.kind}-${entry.at}-${index}`}>
                {entry.item_id ? (
                  <Link href={`/items/${entry.item_id}`} className={rowLink}>
                    {body}
                  </Link>
                ) : (
                  <div className={rowLink}>{body}</div>
                )}
              </li>
            )
          })}
        </ul>
      ) : query.isError ? (
        <BlockError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <BlockLoading rows={3} />
      )}
    </DashboardSection>
  )
}
