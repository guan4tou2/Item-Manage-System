'use client'

import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect } from 'react'

import { PageFrame, PageTitle } from '@/components/common/page-frame'
import { BootstrapAdminNotice } from '@/components/settings/bootstrap-admin-button'
import { SETTINGS_DESKTOP_QUERY, SETTINGS_FIRST_PAGE } from '@/components/settings/settings-nav'
import { SettingsNavList } from '@/components/settings/settings-nav-list'

/**
 * 設定索引：手機與平板的分組清單。
 * 桌面的分區清單常駐在側欄（見 `layout.tsx`），所以在寬視窗直接進入第一個子頁，不停在索引。
 */
export default function SettingsPage() {
  const t = useTranslations()
  const router = useRouter()

  useEffect(() => {
    const media = window.matchMedia?.(SETTINGS_DESKTOP_QUERY)
    if (!media) return
    const enter = () => {
      if (media.matches) router.replace(SETTINGS_FIRST_PAGE)
    }
    enter()
    media.addEventListener('change', enter)
    return () => media.removeEventListener('change', enter)
  }, [router])

  return (
    <PageFrame width="form" className="lg:hidden">
      <PageTitle>{t('settings.title')}</PageTitle>
      <BootstrapAdminNotice className="rounded-md border border-input p-3" />
      <SettingsNavList variant="index" />
    </PageFrame>
  )
}
