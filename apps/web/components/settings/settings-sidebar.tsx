'use client'

import { useTranslations } from 'next-intl'

import { BootstrapAdminNotice } from '@/components/settings/bootstrap-admin-button'
import { SettingsNavList } from '@/components/settings/settings-nav-list'

/** 桌面的設定側欄：捲動內容時固定在畫面上，清單過長時自己捲動。列印時不出現。 */
export function SettingsSidebar() {
  const t = useTranslations()
  return (
    <nav
      aria-label={t('settings.title')}
      className="hidden self-start p-6 pr-0 lg:sticky lg:top-16 lg:block lg:max-h-[calc(100dvh-4rem)] lg:overflow-y-auto print:hidden"
    >
      <p className="mb-4 px-2 text-lg font-semibold">{t('settings.title')}</p>
      <BootstrapAdminNotice className="mb-4 rounded-md border border-input p-3" />
      <SettingsNavList variant="sidebar" />
    </nav>
  )
}
