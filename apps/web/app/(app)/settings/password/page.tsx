"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"

import { LogoutAllSection } from "@/components/settings/logout-all-section"
import { PasswordForm } from "@/components/settings/password-form"
import { SettingsPageShell } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"
import { useLoginMethods } from "@/lib/hooks/use-login-methods"

export default function SettingsPasswordPage() {
  const t = useTranslations()
  // Phase 54：以外部登入建立的帳號沒有「目前密碼」可填，改引導到登入方式頁設定。
  const methods = useLoginMethods()
  const noPassword = methods.data?.has_password === false
  return (
    <SettingsPageShell
      title={t("settings.index.pages.password.title")}
      description={t("settings.index.pages.password.description")}
    >
      <div className="space-y-8">
        {noPassword ? (
          <div className="max-w-md space-y-3">
            <p className="text-sm text-muted-foreground">{t("oauth.settings.noPasswordYet")}</p>
            <Button asChild variant="outline">
              <Link href="/settings/linked-accounts">{t("oauth.settings.goToLoginMethods")}</Link>
            </Button>
          </div>
        ) : (
          <PasswordForm />
        )}
        <LogoutAllSection />
      </div>
    </SettingsPageShell>
  )
}
