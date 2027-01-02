'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { ExpiryText } from '@/components/vouchers/expiry-text'
import { useVouchers } from '@/lib/hooks/use-vouchers'
import { cn } from '@/lib/utils'

import { DashboardSection, rowLink, sectionLink } from './section'

const SHOWN = 3
const SOON_DAYS = 14

/** 兩週內到期、還沒用的票券；沒有時整個區塊不出現。讀取失敗也不佔位，票券頁會說明。 */
export function VouchersCard() {
  const t = useTranslations('vouchers')
  const rows = (useVouchers().data ?? []).filter(
    (row) => row.status === 'active' && row.days_left !== null && row.days_left <= SOON_DAYS,
  )
  if (rows.length === 0) return null
  return (
    <DashboardSection
      title={t('soonTitle')}
      data-testid="vouchers-card"
      action={<Link href={'/vouchers' as never} className={sectionLink}>{t('viewAll')}</Link>}
    >
      <ul className="divide-y border-y">
        {rows.slice(0, SHOWN).map((row) => (
          <li key={row.id}>
            <Link href={`/vouchers/${row.id}` as never} className={cn(rowLink, 'flex-wrap gap-y-0.5')}>
              <span className="min-w-0 flex-1 basis-32 font-medium [overflow-wrap:anywhere]">{row.name}</span>
              <ExpiryText voucher={row} className="ml-auto text-right" />
            </Link>
          </li>
        ))}
      </ul>
    </DashboardSection>
  )
}
