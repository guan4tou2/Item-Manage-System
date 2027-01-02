'use client'

import type { Route } from 'next'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { useItems } from '@/lib/hooks/use-items'
import { cn } from '@/lib/utils'

import { rowLink } from './section'

/** 還沒選位置的物品（含家人共用的），誰有空都能補；沒有時不出現。 */
export function UnplacedRow() {
  const t = useTranslations('dashboard')
  const total = useItems({ unplaced: true, perPage: 1 }).data?.total ?? 0
  if (total === 0) return null
  return (
    <p className="border-y" data-testid="unplaced-row">
      <Link href={'/items?unplaced=true' as Route} className={cn(rowLink, 'font-medium')}>
        {t('unplaced', { count: total })}
        <span className="shrink-0 text-primary">{t('unplacedAction')}</span>
      </Link>
    </p>
  )
}
