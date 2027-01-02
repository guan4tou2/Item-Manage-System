'use client'

import { Plus } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { BlockLoading } from '@/components/common/block-state'
import { EditableOnly } from '@/components/common/editable-only'
import { PageFrame, PageHeading } from '@/components/common/page-frame'
import { ActiveLoansCard } from '@/components/dashboard/active-loans-card'
import { ActivityFeed } from '@/components/dashboard/activity-feed'
import { ExpiryCard } from '@/components/dashboard/expiry-card'
import { FirstRun } from '@/components/dashboard/first-run'
import { FrequentUseCard } from '@/components/dashboard/frequent-use-card'
import { LowStockCard } from '@/components/dashboard/low-stock-card'
import { DashboardReturnSummary } from '@/components/dashboard/return-summary'
import { UnplacedRow } from '@/components/dashboard/unplaced-row'
import { RunningOutCard } from '@/components/dashboard/running-out-card'
import { VouchersCard } from '@/components/dashboard/vouchers-card'
import { DashboardTools } from '@/components/home/dashboard-tools'
import { Reminders } from '@/components/home/reminders'
import { Button } from '@/components/ui/button'
import { useItems } from '@/lib/hooks/use-items'

/**
 * 首頁：今天要處理什麼、東西在哪裡（DESIGN.md §1、§7.1）。
 * 只放會讓人採取行動的區塊；總數與估值在「統計」，家務在「我的家」。
 */
export default function DashboardPage() {
  const t = useTranslations()
  // 以「看得到的物品」判斷是否為空帳號：唯讀成員自己沒有物品，但看得到家人共用的。
  const visible = useItems({ perPage: 1 })
  const checking = visible.data === undefined && !visible.isError
  const firstRun = visible.data?.total === 0

  return (
    <PageFrame>
      <PageHeading title={t('dashboard.title')}>
        {!checking && !firstRun && (
          <Button asChild variant="outline">
            <Link href="/home?tab=tools">{t('living.photoBrowse')}</Link>
          </Button>
        )}
        {!checking && !firstRun && (
          <EditableOnly>
            <Button asChild>
              <Link href="/items/new">
                <Plus aria-hidden />
                {t('home.addItem')}
              </Link>
            </Button>
          </EditableOnly>
        )}
      </PageHeading>
      {checking ? (
        <BlockLoading rows={4} />
      ) : firstRun ? (
        <>
          {/* 家人可能先分享了禮券，還沒登記任何物品 */}
          <VouchersCard />
          <FirstRun />
        </>
      ) : (
        <>
          <DashboardReturnSummary />
          <DashboardTools />
          <div className="grid gap-x-10 gap-y-6 md:grid-cols-2 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="min-w-0 space-y-6">
              <ExpiryCard />
              <VouchersCard />
              <FrequentUseCard />
              <RunningOutCard />
              <LowStockCard />
              <EditableOnly>
                <UnplacedRow />
              </EditableOnly>
            </div>
            <div className="min-w-0 space-y-6">
              <ActiveLoansCard />
              <Reminders compact />
              <ActivityFeed />
            </div>
          </div>
        </>
      )}
    </PageFrame>
  )
}
