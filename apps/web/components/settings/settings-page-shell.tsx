import { PageFrame, PageHeading } from '@/components/common/page-frame'
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'

export function SettingsPageShell({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  const t = useTranslations()
  return (
    <PageFrame width="reading">
      <div>
        <Link
          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline"
          href="/settings"
        >
          <ChevronLeft className="size-4" aria-hidden />
          {t('settings.title')}
        </Link>
        <PageHeading title={title} description={description} />
      </div>
      {children}
    </PageFrame>
  )
}
