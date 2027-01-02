import type { ReactNode } from 'react'

import { SettingsSectionLayout } from '@/components/settings/settings-section-layout'

/**
 * 設定的版面（Phase 59）。
 * - 桌面（≥1024px）：分區清單常駐在內容左側，換頁不必回到索引。
 * - 手機與平板：`/settings` 是分組清單，點進子頁後以 `BackLink` 返回。
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <SettingsSectionLayout>{children}</SettingsSectionLayout>
}
