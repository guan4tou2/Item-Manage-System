"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"

import { BlockEmpty } from "@/components/common/block-state"
import { Button } from "@/components/ui/button"

interface Props {
  /** 月報開關；還沒讀到偏好時為 undefined。 */
  monthlyEnabled?: boolean
  /** 週報開關；還沒讀到偏好時為 undefined。 */
  weeklyEnabled?: boolean
}

/**
 * 報表清單的空白狀態：一句話說明第一份報表什麼時候會出現（DESIGN.md §7.5 報表）。
 * 兩種報表都關閉時才附上前往設定的動作。
 */
export function ReportsEmpty({ monthlyEnabled, weeklyEnabled }: Props) {
  const t = useTranslations("reports.empty")
  if (monthlyEnabled === undefined || weeklyEnabled === undefined) {
    return <BlockEmpty>{t("none")}</BlockEmpty>
  }
  if (!monthlyEnabled && !weeklyEnabled) {
    return (
      <BlockEmpty
        action={
          <Button asChild variant="outline">
            <Link href="/settings/reports">{t("openSettings")}</Link>
          </Button>
        }
      >
        {t("disabled")}
      </BlockEmpty>
    )
  }
  return (
    <BlockEmpty>
      {t(monthlyEnabled && weeklyEnabled ? "both" : monthlyEnabled ? "firstMonth" : "weeklyOnly")}
    </BlockEmpty>
  )
}
