import type { ReactNode } from 'react'

import { Skeleton } from '@/components/ui/skeleton'

interface Props {
  label: string
  value?: number
  icon?: ReactNode
  loading?: boolean
  tone?: 'warn'
}

export function StatCard({ label, value, icon, loading, tone }: Props) {
  return (
    <div role="group" aria-label={label} className="space-y-1 min-w-0">
      <div className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
        {icon}
        {label}
      </div>
      {loading ? (
        <Skeleton className="h-8 w-16" />
      ) : (
        <div
          className={`text-2xl font-semibold [overflow-wrap:anywhere] tabular-nums ${tone === 'warn' && value && value > 0 ? 'text-badge-expired dark:text-foreground' : ''}`}
        >
          {value?.toLocaleString('en-US') ?? '—'}
        </div>
      )}
    </div>
  )
}
