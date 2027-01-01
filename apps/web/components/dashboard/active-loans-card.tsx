'use client'

import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'

import { BlockError, BlockLoading } from '@/components/common/block-state'
import { formatDate } from '@/lib/format/date'
import { useItems } from '@/lib/hooks/use-items'
import { useActiveLoans } from '@/lib/hooks/use-stats'

import { DashboardSection, rowLink, sectionLink } from './section'

const SHOWN = 5

/**
 * 借出中的物品。名單取自物品清單（含家人共用的物品），借用人與預計歸還日只有
 * 物主讀得到，所以讀不到時只列名稱。沒有借出時整個區塊不出現。
 */
export function ActiveLoansCard() {
  const t = useTranslations('dashboard.activeLoans')
  const locale = useLocale()
  const borrowed = useItems({ loan: 'borrowed', perPage: SHOWN })
  const overdue = useItems({ loan: 'overdue', perPage: SHOWN })
  const details = useActiveLoans(20)

  if (borrowed.data?.total === 0) return null

  const late = new Set(overdue.data?.items.map((item) => item.id))
  const rows = [
    ...(overdue.data?.items ?? []),
    ...(borrowed.data?.items ?? []).filter((item) => !late.has(item.id)),
  ].slice(0, SHOWN)

  function detail(itemId: string) {
    const loan = details.data?.find((row) => row.item_id === itemId)
    if (!loan) return null
    const parts = [
      loan.borrower_label ? t('lentTo', { borrower: loan.borrower_label }) : null,
      loan.expected_return
        ? t('due', { date: formatDate(loan.expected_return + 'T00:00:00', locale) })
        : null,
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : null
  }

  return (
    <DashboardSection
      title={t('title')}
      action={
        borrowed.data && borrowed.data.total > rows.length ? (
          <Link href="/items?loan=borrowed" className={sectionLink}>
            {t('viewAll', { count: borrowed.data.total })}
          </Link>
        ) : null
      }
    >
      {borrowed.data ? (
        <ul className="divide-y border-y">
          {rows.map((item) => {
            const info = detail(item.id)
            return (
              <li key={item.id}>
                <Link href={`/items/${item.id}`} className={rowLink}>
                  <span className="min-w-0">
                    <span className="block font-medium [overflow-wrap:anywhere]">{item.name}</span>
                    {info && (
                      <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {info}
                      </span>
                    )}
                  </span>
                  {late.has(item.id) && (
                    <span className="shrink-0 font-medium text-destructive">{t('overdue')}</span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      ) : borrowed.isError ? (
        <BlockError
          error={borrowed.error}
          retrying={borrowed.isFetching}
          onRetry={() => {
            void borrowed.refetch()
            void overdue.refetch()
          }}
        />
      ) : (
        <BlockLoading rows={2} />
      )}
    </DashboardSection>
  )
}
