'use client'

import { useSearchParams } from 'next/navigation'

import { EditableOnly } from '@/components/common/editable-only'
import { useAutoRetry } from '@/components/dashboard/use-auto-retry'
import { HouseholdActivity } from '@/components/inventory/household-activity'

import { Checklists } from './checklists'
import { DeviceSettings } from './device'
import { FoodPanel } from './food-panel'
import { HandoffPanel } from './handoff'
import { HOME_TABS, type HomeTab, HomeShortcuts } from './home-shortcuts'
import { HomeStorage } from './home-storage'
import { InventoryReview } from './inventory-review'
import { LivingReview } from './living-review'
import { OfflineLookup } from './offline-lookup'
import { PhotoBrowser } from './photo-browser'
import { Reminders } from './reminders'

const columns = 'grid items-start gap-x-10 gap-y-8 lg:grid-cols-2'

export function HouseholdHub() {
  useAutoRetry()
  const raw = useSearchParams().get('tab')
  const tab: HomeTab = HOME_TABS.includes(raw as HomeTab) ? (raw as HomeTab) : 'today'
  return (
    <>
      <HomeShortcuts selected={tab} />
      {tab === 'today' && (
        <div className={columns}>
          <Reminders />
          <div className="min-w-0 space-y-8">
            <HandoffPanel />
            <HouseholdActivity />
          </div>
        </div>
      )}
      {tab === 'food' && <FoodPanel />}
      {tab === 'organize' && (
        <div className="space-y-8">
          <InventoryReview />
          <div className={columns}>
            <LivingReview />
            <EditableOnly>
              <HomeStorage />
            </EditableOnly>
          </div>
        </div>
      )}
      {tab === 'tools' && (
        <div className="space-y-8">
          <PhotoBrowser />
          <div className={columns}>
            <EditableOnly>
              <Checklists />
            </EditableOnly>
            <OfflineLookup />
          </div>
        </div>
      )}
      {tab === 'settings' && <DeviceSettings />}
    </>
  )
}
