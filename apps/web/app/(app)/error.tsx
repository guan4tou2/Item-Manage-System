'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { PageFrame, PageTitle } from '@/components/common/page-frame'
import { Button } from '@/components/ui/button'

export default function PageError({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const t = useTranslations()
  return (
    <PageFrame width="form">
      <PageTitle role="alert">{t('interface.loadFailed')}</PageTitle>
      <div className="flex flex-wrap gap-3">
        <Button onClick={reset}>{t('state.retry')}</Button>
        <Button asChild variant="outline">
          <Link href="/dashboard">{t('interface.backHome')}</Link>
        </Button>
      </div>
    </PageFrame>
  )
}
