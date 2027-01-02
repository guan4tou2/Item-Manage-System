"use client"
import { clearSignedOut, markSignedOut } from "@/lib/auth/return-path"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { ConfirmAction } from "@/components/settings/confirm-action"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { usePendingItems } from "@/lib/offline/runtime"
import { useLogoutAll } from "@/lib/auth/use-auth"

export function LogoutAllSection() {
  const t = useTranslations("settings.password.logoutAll")
  const offline = useTranslations("offline")
  const describe = useApiErrorMessage()
  const pending = usePendingItems()
  const router = useRouter()
  const logoutAll = useLogoutAll()

  const confirm = async () => {
    markSignedOut()
    try {
      await logoutAll.mutateAsync()
      // 成功後 store 已清空；對齊 user-menu 的登出做法導回登入頁
      router.push("/login")
    } catch (error) {
      clearSignedOut()
      toast.error(describe(error, t("failed")))
    }
  }

  return (
    <SettingsSection id="logout-all-title" title={t("title")} description={t("description")}>
      <ConfirmAction
        trigger={
          <Button type="button" variant="outline" disabled={logoutAll.isPending}>
            {t("button")}
          </Button>
        }
        title={t("confirmTitle")}
        body={
          <>
            {t("confirmBody")}
            {pending.length > 0 && <span className="mt-2 block">{offline("logoutWarning")}</span>}
          </>
        }
        confirmLabel={t("confirm")}
        cancelLabel={t("cancel")}
        onConfirm={() => void confirm()}
      />
    </SettingsSection>
  )
}
