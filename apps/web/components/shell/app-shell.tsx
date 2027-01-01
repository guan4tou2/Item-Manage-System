import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'

import { DeviceGuard } from '@/components/home/device'
import { ConnectionBanner } from '@/components/common/connection-banner'
import { AppHeader } from './app-header'
import { MobileBar } from './mobile-bar'
import { ViewerBanner } from './viewer-banner'

export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations()
  return (
    <div className="flex min-h-dvh flex-col bg-canvas print:bg-background">
      <DeviceGuard />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:p-3"
      >
        {t('a11y.skipContent')}
      </a>
      <AppHeader />
      <ViewerBanner />
      <ConnectionBanner />
      <main
        id="main-content"
        tabIndex={-1}
        className="min-w-0 flex-1 pb-[calc(4rem+env(safe-area-inset-bottom))] outline-none lg:pb-0"
      >
        {children}
      </main>
      <MobileBar />
    </div>
  )
}
