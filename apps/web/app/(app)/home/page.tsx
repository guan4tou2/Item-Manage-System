import { PageFrame, PageTitle } from "@/components/common/page-frame"
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { Suspense } from 'react'
import { HouseholdHub } from '@/components/home/household-hub'
import { Button } from '@/components/ui/button'

export default function HomePage() {
  const t = useTranslations()
  return (
    <PageFrame>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t('home.title')}</PageTitle>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href="/collaboration">{t('nav.collab')}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/locations">{t('nav.locations')}</Link>
          </Button>
          <Button asChild>
            <Link href="/items">{t('home.openItems')}</Link>
          </Button>
        </div>
      </div>
      <Suspense fallback={<p>{t('home.loading')}</p>}>
        <HouseholdHub />
      </Suspense>
    </PageFrame>
  )
}
