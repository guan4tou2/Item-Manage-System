"use client"

import Link from "next/link"
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CircleAlert, CircleCheck, Clock } from "lucide-react"

import { QueryBlock } from "@/components/common/block-state"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { useServerHasExternalChannels } from "@/components/settings/use-channel-status"
import { Button } from "@/components/ui/button"
import { apiFetch } from "@/lib/api/client"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatDateTime } from "@/lib/format/date"
import { useJobStatus } from "@/lib/hooks/use-job-status"
import { useMe } from "@/lib/hooks/use-profile"

const JOB_NAME = "expiry-scan"

function RunStatus({ status }: { status: string }) {
  const t = useTranslations("settings.reminders")
  if (status === "succeeded") {
    return (
      <span className="flex items-center gap-1.5 text-success">
        <CircleCheck className="size-4" aria-hidden="true" />
        {t("lastRunSucceeded")}
      </span>
    )
  }
  if (status === "failed") {
    return (
      <span className="flex items-center gap-1.5 text-destructive">
        <CircleAlert className="size-4" aria-hidden="true" />
        {t("lastRunFailed")}
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <Clock className="size-4" aria-hidden="true" />
      {t("lastRunRunning")}
    </span>
  )
}

/**
 * 到期提醒（唯讀）：提醒時間、伺服器排程上次執行的結果、測試通知。
 * 排程由伺服器內建的 scheduler 每天執行，使用者不需要設定任何東西；停跑時只說明狀況與該找誰。
 */
export function RemindersPanel() {
  const t = useTranslations("settings.reminders")
  const channelLabel = useTranslations("settings.notificationPreferences.channelLabels")
  const locale = useLocale()
  const status = useJobStatus(JOB_NAME)
  const me = useMe()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const serverHasChannels = useServerHasExternalChannels()
  const [testBusy, setTestBusy] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)

  async function sendTest() {
    setTestBusy(true)
    setTestResult(null)
    try {
      const response = await apiFetch("/notifications/test-delivery", { method: "POST", accessToken: token })
      const result = (await response.json()) as { in_app: boolean; channels: Record<string, boolean> }
      const external = Object.entries(result.channels)
      const name = (key: string) => (channelLabel.has(key as never) ? channelLabel(key as never) : key)
      setTestResult({
        ok: true,
        text: external.length
          ? t("testResult", {
              channels: external
                .map(([key, ok]) => t(ok ? "testChannelSent" : "testChannelFailed", { channel: name(key) }))
                .join(t("testChannelSeparator")),
            })
          : t(serverHasChannels === true ? "testInAppOnly" : "testInAppDone"),
      })
    } catch (error) {
      setTestResult({ ok: false, text: describe(error, t("testFailed")) })
    } finally {
      setTestBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <QueryBlock query={status} loadingRows={4} errorMessage={t("loadFailed")}>
        {(data) => {
          const last = data.last_run ?? null
          const warning =
            last === null
              ? t("warnNever")
              : data.stale
                ? t("warnStale", { hours: data.thresholds.stale_after_hours })
                : last.status === "failed"
                  ? t("warnFailed")
                  : null
          return (
            <>
              <SettingsSection
                id="reminders-thresholds-title"
                title={t("thresholdsTitle")}
                description={t("thresholdsNote")}
              >
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {(data.thresholds.advance_days ?? []).map((days) => (
                    <li key={days}>{days === 0 ? t("thresholdDueToday") : t("thresholdAdvance", { days })}</li>
                  ))}
                  {data.thresholds.expired_stop_days != null ? (
                    <li>{t("thresholdExpiredStop", { days: data.thresholds.expired_stop_days })}</li>
                  ) : null}
                  <li>{t("thresholdLoanOverdue")}</li>
                  <li>{t("thresholdRunningOut")}</li>
                </ul>
              </SettingsSection>

              <SettingsSection id="reminders-last-run-title" title={t("lastRunTitle")}>
                <div className="space-y-2 text-sm">
                  {last === null ? (
                    <p className="text-muted-foreground">{t("lastRunNever")}</p>
                  ) : (
                    <>
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <RunStatus status={last.status} />
                        <span className="tabular-nums text-muted-foreground">
                          {formatDateTime(last.started_at, locale)}
                        </span>
                      </p>
                      {last.result ? (
                        <p className="tabular-nums text-muted-foreground">
                          {t("lastRunSummary", {
                            processed: Number(last.result.processed ?? 0),
                            emitted: Number(last.result.emitted ?? 0),
                          })}
                        </p>
                      ) : null}
                    </>
                  )}
                  {warning ? (
                    <p role="status" className="max-w-measure text-warning">
                      {warning}{" "}
                      {me.data?.is_admin ? (
                        <Link className="underline underline-offset-4" href="/settings/operations">
                          {t("warnAdminLink")}
                        </Link>
                      ) : (
                        t("warnAskAdmin")
                      )}
                    </p>
                  ) : null}
                </div>
              </SettingsSection>
            </>
          )
        }}
      </QueryBlock>

      <SettingsSection id="reminders-test-title" title={t("testTitle")} description={t(serverHasChannels === true ? "testDescription" : "testDescriptionInApp")}>
        <Button
          type="button"
          variant="outline"
          disabled={testBusy || !token}
          aria-busy={testBusy}
          onClick={() => void sendTest()}
        >
          {t("testSend")}
        </Button>
        {testResult ? (
          <p role="status" className={testResult.ok ? "text-sm" : "text-sm text-destructive"}>
            {testResult.text}
          </p>
        ) : null}
      </SettingsSection>
    </div>
  )
}
