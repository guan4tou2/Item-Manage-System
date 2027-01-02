import { SiteBrand } from "@/components/common/site-brand"
import { getTranslations } from "next-intl/server"
import type { ReactNode } from "react"

/**
 * 登入、註冊與重設密碼共用的版面：站名加一個單欄表單區塊（DESIGN.md §2.1、§7.1）。
 * 手機上表單靠上、不加外框，鍵盤出現時欄位仍在畫面內；平板與桌面置中並加細邊框。
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("auth")
  return (
    <main className="flex min-h-dvh flex-col items-center bg-canvas px-4 pt-8 pb-10 sm:justify-center sm:py-12">
      <div className="w-full max-w-sm sm:max-w-[26rem]">
        <SiteBrand className="mb-6 max-w-full text-lg" />
        <noscript>
          <p className="mb-4 text-sm text-destructive">{t("needsJavaScript")}</p>
        </noscript>
        <div className="sm:rounded-lg sm:border sm:bg-card sm:p-8 sm:text-card-foreground">
          {children}
        </div>
      </div>
    </main>
  )
}
