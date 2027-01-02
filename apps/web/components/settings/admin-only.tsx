"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"

import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"
import { Button } from "@/components/ui/button"
import { useMe } from "@/lib/hooks/use-profile"

/**
 * 管理員頁面的守衛。導覽不會把這些頁面列給非管理員；直接輸入網址時在這裡擋下，
 * 並提供回到設定的下一步（NAV-05）。後端仍會驗證權限。
 */
export function AdminOnly({ children }: { children: ReactNode }) {
  const t = useTranslations()
  const me = useMe()

  if (me.data === undefined) {
    if (me.isError) {
      return (
        <BlockError
          message={t("settings.adminOnly.error")}
          onRetry={() => void me.refetch()}
          retrying={me.isFetching}
        />
      )
    }
    return <BlockLoading rows={2} />
  }

  if (me.data.is_admin !== true) {
    return (
      <BlockEmpty
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/settings">{t("settings.adminOnly.back")}</Link>
          </Button>
        }
      >
        {t("settings.adminOnly.prompt")}
      </BlockEmpty>
    )
  }

  return <>{children}</>
}
