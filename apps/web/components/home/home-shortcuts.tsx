'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

export const HOME_TABS = ['today', 'food', 'organize', 'tools', 'settings'] as const
export type HomeTab = (typeof HOME_TABS)[number]

/** 「我的家」的分頁：選取狀態寫在網址（`?tab=`），可以直接分享或加入書籤。 */
export function HomeShortcuts({ selected }: { selected: HomeTab }) {
  const t = useTranslations('living')
  return (
    <nav aria-label={t('tabs')} className="flex flex-wrap gap-x-1 border-b text-sm">
      {HOME_TABS.map((tab) => (
        <Link
          key={tab}
          href={tab === 'today' ? '/home' : `/home?tab=${tab}`}
          aria-current={tab === selected ? 'page' : undefined}
          className="inline-flex min-h-11 min-w-11 items-center justify-center border-b-2 border-transparent px-3 font-medium text-muted-foreground hover:border-border hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-primary sm:px-4"
        >
          {t(tab)}
        </Link>
      ))}
    </nav>
  )
}
