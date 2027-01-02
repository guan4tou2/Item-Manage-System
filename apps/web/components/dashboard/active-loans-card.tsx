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
 * 借出中的物品。名單取自物品清單（含家人共用的物品）；預計歸還日在物品上（`loan_due`），
 * 借用人來自借出明細——明細現在也是家庭可見範圍（RO-02），受邀成員看到的和擁有者一樣。
 * 沒有借出時整個區塊不出現。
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

  function detail(item: { id: string; loan_due?: string | null }) {
    const loan = details.data?.find((row) => row.item_id === item.id)
    // 同一件物品借給不只一人時，物品上的 loan_due 是最早的那一筆
    const due = item.loan_due ?? loan?.expected_return
    const parts = [
      loan?.borrower_label ? t('lentTo', { borrower: loan.borrower_label }) : null,
      due ? t('due', { date: formatDate(due, locale) }) : null,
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
            const info = detail(item)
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
                  {(item.loan_overdue || late.has(item.id)) && (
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
