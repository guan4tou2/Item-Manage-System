'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { useReadOnly } from '@/lib/auth/use-readonly'

import { sectionLink } from './section'
import { WelcomeSetupButton } from './welcome-setup'

/**
 * 還沒有任何看得到的物品時的首頁（DESIGN.md §7.1、§7.4）：一句原因加一個主要動作，
 * 不畫空的統計或清單。唯讀成員沒有可以建立的東西，只說明去哪裡看。
 */
export function FirstRun() {
  const t = useTranslations('dashboard.firstRun')
  const readOnly = useReadOnly()
  return (
    <section className="max-w-measure space-y-3" data-testid="first-run">
      <h2 className="text-base font-semibold">{t(readOnly ? 'viewerTitle' : 'title')}</h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t(readOnly ? 'viewerBody' : 'body')}
      </p>
      {readOnly ? (
        <Link href="/collaboration" className={sectionLink}>
          {t('openSharing')}
        </Link>
      ) : (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <WelcomeSetupButton />
          <Link href="/items/new" className={sectionLink}>
            {t('addDirectly')}
          </Link>
        </div>
      )}
    </section>
  )
}
