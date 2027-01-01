import { useTranslations } from 'next-intl'
import { Suspense } from 'react'

import { BlockLoading } from '@/components/common/block-state'
import { PageFrame, PageTitle } from '@/components/common/page-frame'
import { HouseholdHub } from '@/components/home/household-hub'

/** 我的家：家務用的工作區（提醒與交接、食品、整理、工具）。今天要處理的事在首頁。 */
export default function HomePage() {
  const t = useTranslations()
  return (
    <PageFrame>
      <PageTitle>{t('home.title')}</PageTitle>
      <Suspense fallback={<BlockLoading rows={4} />}>
        <HouseholdHub />
      </Suspense>
    </PageFrame>
  )
}
