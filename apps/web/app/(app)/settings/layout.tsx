import type { ReactNode } from 'react'

import { SettingsSidebar } from '@/components/settings/settings-sidebar'

/**
 * 設定的版面（Phase 59）。
 * - 桌面（≥1024px）：分區清單常駐在內容左側，換頁不必回到索引。
 * - 手機與平板：`/settings` 是分組清單，點進子頁後以 `BackLink` 返回。
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-7xl lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <SettingsSidebar />
      <div className="min-w-0">{children}</div>
    </div>
  )
}
