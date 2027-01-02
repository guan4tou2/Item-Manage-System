'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import { SectionLayout } from '@/components/common/section-nav'
import { BootstrapAdminNotice } from '@/components/settings/bootstrap-admin-button'
import { useSettingsNav } from '@/components/settings/settings-nav-list'

/**
 * 設定的版面：桌面（≥1024px）用 WS-1 的 `SectionLayout` 把分區清單常駐在內容左側，
 * 清單與手機索引共用同一份資料與權限篩選（`useSettingsNav`）。
 */
export function SettingsSectionLayout({ children }: { children: ReactNode }) {
  const t = useTranslations()
  const { groups } = useSettingsNav('')
  return (
    <SectionLayout
      label={t('settings.title')}
      groups={groups.map((group) => ({
        label: group.title,
        items: group.pages.map((page) => ({ href: page.href, label: page.title })),
      }))}
    >
      {/* 手機與平板的提示在索引頁；桌面不經過索引，放在內容上方 */}
      <div className="hidden px-6 pt-6 empty:hidden lg:block">
        <BootstrapAdminNotice className="max-w-3xl rounded-md border border-input p-3" />
      </div>
      {children}
    </SectionLayout>
  )
}
