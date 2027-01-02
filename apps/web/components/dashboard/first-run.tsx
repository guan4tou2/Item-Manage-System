'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { BlockLoading } from '@/components/common/block-state'
import { Button } from '@/components/ui/button'
import { useReadOnly } from '@/lib/auth/use-readonly'
import { useGroups } from '@/lib/hooks/use-groups'

import { sectionLink } from './section'
import { WelcomeSetupButton } from './welcome-setup'

/**
 * 還沒有任何看得到的物品時的首頁（DESIGN.md §7.1、§7.4）：一句原因加一個主要動作，
 * 不畫空的統計或清單。
 *
 * 「建立家庭空間」只給自己開始的人。已經加入別人家庭的成員看到的是「家裡還沒有共用物品」，
 * 唯讀成員沒有可以建立的東西，只說明去哪裡看。家庭資料讀不到時不猜，當成已加入家庭。
 */
export function FirstRun() {
  const t = useTranslations('dashboard.firstRun')
  const readOnly = useReadOnly()
  const groups = useGroups()
  if (!readOnly && groups.data === undefined && !groups.isError) {
    return <BlockLoading rows={2} />
  }
  const joined = groups.data === undefined || groups.data.some((group) => !group.is_owner)
  const kind = readOnly ? 'viewer' : joined ? 'member' : 'owner'
  return (
    <section className="max-w-measure space-y-3" data-testid="first-run" data-kind={kind}>
      <h2 className="text-base font-semibold">
        {t(kind === 'viewer' ? 'viewerTitle' : kind === 'member' ? 'memberTitle' : 'title')}
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t(kind === 'viewer' ? 'viewerBody' : kind === 'member' ? 'memberBody' : 'body')}
      </p>
      {kind === 'viewer' && (
        <Link href="/collaboration" className={sectionLink}>
          {t('openSharing')}
        </Link>
      )}
      {kind === 'member' && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <Button asChild>
            <Link href="/items/new">{t('addItem')}</Link>
          </Button>
          <Link href="/collaboration" className={sectionLink}>
            {t('openSharing')}
          </Link>
        </div>
      )}
      {kind === 'owner' && (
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
