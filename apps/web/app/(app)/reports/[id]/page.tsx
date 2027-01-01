"use client"

import { useParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"

import { BackLink } from "@/components/common/back-link"
import { BlockEmpty, QueryBlock } from "@/components/common/block-state"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { reportPeriodLabel } from "@/components/reports/report-list"
import { ReportSummary } from "@/components/reports/report-summary"
import { ApiError } from "@/lib/api/client"
import { formatDateTime } from "@/lib/format/date"
import { useReport } from "@/lib/hooks/use-reports"

/** 單份報表：返回連結、週期標題、產生時間，以及各區塊的對照表。 */
export default function ReportDetailPage() {
  const t = useTranslations("reports")
  const locale = useLocale()
  const params = useParams()
  const report = useReport(String(params.id))
  const notFound = report.error instanceof ApiError && report.error.status === 404

  return (
    <PageFrame>
      <BackLink href="/reports">{t("title")}</BackLink>
      {notFound ? (
        <>
          <PageTitle>{t("title")}</PageTitle>
          <BlockEmpty>{t("detail.notFound")}</BlockEmpty>
        </>
      ) : (
        <QueryBlock query={report} loadingRows={6}>
          {(data) => (
            <>
              <div className="space-y-1">
                <PageTitle>
                  {t(data.kind === "weekly" ? "detail.headingWeekly" : "detail.heading", {
                    period: reportPeriodLabel(data, locale),
                  })}
                </PageTitle>
                <p className="text-sm text-muted-foreground" data-testid="report-generated-at">
                  {t("generatedAt", { time: formatDateTime(data.generated_at, locale) })}
                </p>
              </div>
              <ReportSummary payload={data.payload} />
            </>
          )}
        </QueryBlock>
      )}
    </PageFrame>
  )
}
