'use client'
import { HomeShortcuts } from './home-shortcuts'
import { useSearchParams } from 'next/navigation'

import { EditableOnly } from '@/components/common/editable-only'
import { Checklists } from './checklists'
import { OfflineLookup } from './offline-lookup'
import { HandoffPanel } from './handoff'
import { Reminders } from './reminders'
import { HomeStorage } from './home-storage'
import { InventoryReview } from './inventory-review'
import { LivingReview } from './living-review'
import { FoodPanel } from './food-panel'
import { DeviceSettings, useOrder } from './device'

export function HouseholdHub() {
  const params = useSearchParams()
  const { arranged } = useOrder()
  const raw = params.get('tab')
  const tab = raw && [...arranged, 'settings'].includes(raw) ? raw : 'today'
  return (
    <>
      <HomeShortcuts selected={tab} />
      {tab === 'today' && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Reminders />
          <HandoffPanel />
        </div>
      )}
      {tab === 'food' && <FoodPanel />}
      {tab === 'organize' && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="min-w-0 lg:col-span-2"><InventoryReview /></div>
          <LivingReview />
          <EditableOnly>
            <HomeStorage />
          </EditableOnly>
        </div>
      )}
      {tab === 'tools' && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <EditableOnly>
            <Checklists />
          </EditableOnly>
          <OfflineLookup />
        </div>
      )}
      {tab === 'settings' && (
        <div className="max-w-xl">
          <DeviceSettings />
        </div>
      )}
    </>
  )
}
