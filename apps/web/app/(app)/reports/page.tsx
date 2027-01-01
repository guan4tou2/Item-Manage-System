"use client"

import { useTranslations } from "next-intl"

import { QueryBlock } from "@/components/common/block-state"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { ReportList } from "@/components/reports/report-list"
import { ReportsEmpty } from "@/components/reports/reports-empty"
import { useReports } from "@/lib/hooks/use-reports"
import { usePreferences } from "@/lib/preferences/use-preferences"

/**
 * 報表清單：每月與每週自動產生的摘要。手機是收據行，平板以上是表格。
 * 還沒有報表時只說第一份什麼時候會出現（DESIGN.md §7.5 報表）。
 */
export default function ReportsPage() {
  const t = useTranslations("reports")
  const reports = useReports()
  const prefs = usePreferences()

  return (
    <PageFrame>
      <PageTitle>{t("title")}</PageTitle>
      <QueryBlock query={reports} loadingRows={4}>
        {(data) =>
          data.items.length === 0 ? (
            <ReportsEmpty
              monthlyEnabled={prefs.data?.report_monthly_enabled}
              weeklyEnabled={prefs.data?.report_weekly_enabled}
            />
          ) : (
            <ReportList reports={data.items} />
          )
        }
      </QueryBlock>
    </PageFrame>
  )
}
