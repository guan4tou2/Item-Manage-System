'use client'

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAuthStore } from '@/lib/auth/auth-store'
import { DashboardTools } from '@/components/home/dashboard-tools'
import { Reminders } from '@/components/home/reminders'
import { HouseholdActivity } from '@/components/inventory/household-activity'
import { InventoryInsights } from '@/components/inventory/inventory-insights'
import { useTranslations } from 'next-intl'

import { ActiveLoansCard } from '@/components/dashboard/active-loans-card'
import { ActivityFeed } from '@/components/dashboard/activity-feed'
import { ExpiryCard } from '@/components/dashboard/expiry-card'
import { LowStockCard } from '@/components/dashboard/low-stock-card'
import { QuickLinks } from '@/components/dashboard/quick-links'
import { RecentItemsCard } from '@/components/dashboard/recent-items-card'
import { DashboardReturnSummary } from '@/components/dashboard/return-summary'
import { StatCard } from '@/components/dashboard/stat-card'
import { ValueCard } from '@/components/dashboard/value-card'
import {
  useActiveLoans,
  useActivity,
  useExpiryStats,
  useLowStock,
  useOverview,
  useRecent,
  useStatsValue,
} from '@/lib/hooks/use-stats'

export default function DashboardPage() {
  const t = useTranslations()
  const owner = useAuthStore((s) => s.user?.id)
  const key = 'ims-simple:' + owner
  const [simple, setSimple] = useState(false)
  useEffect(() => {
    try {
      setSimple(localStorage.getItem(key) === '1')
    } catch {
      /* Session only. */
    }
  }, [key])
  const overview = useOverview()
  const recent = useRecent(5)
  const lowStock = useLowStock(5)
  const activeLoans = useActiveLoans(5)
  const activity = useActivity(10)
  const expiry = useExpiryStats(30)
  const value = useStatsValue()

  return (
    <PageFrame>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t('dashboard.title')}</PageTitle>
        <Button
          variant="secondary"
          aria-pressed={simple}
          onClick={() => {
            try {
              localStorage.setItem(key, simple ? '0' : '1')
            } catch {
              /* Session only. */
            }
            setSimple(!simple)
          }}
        >
          {t(simple ? 'home.full' : 'home.simple')}
        </Button>
      </div>
      <DashboardReturnSummary />
      <DashboardTools simple={simple} empty={overview.data?.total_items === 0} />
      <div className="grid min-w-0 rounded-lg border bg-card text-card-foreground md:grid-cols-2">
        <div className="min-w-0 divide-y border-b md:border-r md:border-b-0">
          <ExpiryCard
            stats={expiry.data}
            loading={expiry.isLoading}
            error={expiry.isError}
            onRetry={() => void expiry.refetch()}
          />
          <Reminders compact />
        </div>
        {lowStock.isError ? (
          <section className="space-y-2 min-w-0 p-4">
            <h2 className="font-semibold">{t('dashboard.lowStock.title')}</h2>
            <p role="alert" className="text-sm">
              {t('home.error')}
            </p>
            <Button variant="outline" onClick={() => void lowStock.refetch()}>
              {t('home.retry')}
            </Button>
          </section>
        ) : (
          <LowStockCard items={lowStock.data ?? []} loading={lowStock.isLoading} />
        )}
      </div>
      {!simple && (
        <>
          {overview.isError ? (
            <div className="flex flex-wrap items-center gap-3">
              <p role="alert" className="text-sm">
                {t('home.error')}
              </p>
              <Button variant="outline" onClick={() => void overview.refetch()}>
                {t('home.retry')}
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-y py-4 sm:grid-cols-4 xl:grid-cols-7">
              {(
                [
                  ['items', 'total_items'],
                  ['quantity', 'total_quantity'],
                  ['categories', 'total_categories'],
                  ['locations', 'total_locations'],
                  ['warehouses', 'total_warehouses'],
                  ['lowStock', 'low_stock_items'],
                  ['activeLoans', 'active_loans'],
                ] as const
              ).map(([label, key]) => (
                <StatCard
                  key={key}
                  label={t('dashboard.overview.' + label)}
                  value={overview.data?.[key]}
                  loading={overview.isLoading}
                  tone={label === 'lowStock' ? 'warn' : undefined}
                />
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <ActiveLoansCard loans={activeLoans.data ?? []} loading={activeLoans.isLoading} />
            <ValueCard
              stats={value.data}
              loading={value.isLoading}
              error={value.isError}
              onRetry={() => void value.refetch()}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <RecentItemsCard
              items={recent.data ?? []}
              loading={recent.isLoading}
              error={recent.isError}
              onRetry={() => void recent.refetch()}
            />
            <ActivityFeed entries={activity.data ?? []} loading={activity.isLoading} />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <HouseholdActivity />
            <InventoryInsights />
          </div>
          <QuickLinks />
        </>
      )}
    </PageFrame>
  )
}
