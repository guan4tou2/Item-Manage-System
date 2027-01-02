"use client"

import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import type { components } from "@ims/api-types"

import { QueryBlock } from "@/components/common/block-state"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { apiFetch, getApiErrorDetail } from "@/lib/api/client"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useAuthStore } from "@/lib/auth/auth-store"
import { formatDate } from "@/lib/format/date"
import { useJobStatus } from "@/lib/hooks/use-job-status"

type Schedule = components["schemas"]["NotificationScheduleRead"]
type ScheduleWrite = components["schemas"]["NotificationScheduleWrite"]
type Channel = ScheduleWrite["digest_channel"]
const scheduleKey = (actor: string | undefined) => ["notification-schedule", actor]

export const nativeSelectClass =
  "min-h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"

/** 瀏覽器支援的 IANA 時區；舊瀏覽器沒有這份清單時只列常用的幾個。 */
function timeZones(current: string): string[] {
  const supported =
    typeof Intl.supportedValuesOf === "function"
      ? Intl.supportedValuesOf("timeZone")
      : ["Asia/Taipei", "Asia/Tokyo", "Asia/Hong_Kong", "Europe/London", "America/New_York", "America/Los_Angeles"]
  const zones = new Set(["Asia/Taipei", "UTC", ...supported])
  zones.add(current)
  return [...zones]
}

function ScheduleForm({ schedule }: { schedule: Schedule }) {
  const t = useTranslations("notificationSchedule")
  const locale = useLocale()
  const token = useAccessToken()
  const actor = useAuthStore((state) => state.user?.id)
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  const [quiet, setQuiet] = useState(schedule.quiet_start != null)
  const [start, setStart] = useState(schedule.quiet_start ?? "22:00")
  const [end, setEnd] = useState(schedule.quiet_end ?? "07:00")
  const [digest, setDigest] = useState(schedule.digest_time != null)
  const [sendAt, setSendAt] = useState(schedule.digest_time ?? "08:00")
  const [channel, setChannel] = useState<Channel>(schedule.digest_channel ?? "in_app")
  const [zone, setZone] = useState(schedule.timezone ?? "Asia/Taipei")
  const [quietError, setQuietError] = useState(false)
  const [channelError, setChannelError] = useState(false)
  const zones = useMemo(() => timeZones(zone), [zone])
  const job = useJobStatus("notification-digest")
  const save = useMutation({
    mutationFn: async (fields: ScheduleWrite): Promise<Schedule> => (await apiFetch("/notifications/schedule", {
      method: "PUT", body: JSON.stringify(fields), accessToken: token,
    })).json(),
    onSuccess: (value) => {
      qc.setQueryData(scheduleKey(actor), value)
      toast.success(t("saved"))
    },
    onError: (error) => {
      if (getApiErrorDetail(error) === "digest_channel_unavailable") {
        setChannelError(true)
        document.getElementById("schedule-channel")?.focus()
      } else toast.error(describe(error, t("saveError")))
    },
  })
  const channelAvailable = schedule.available_channels.includes(channel)
  // 安靜時段只影響站外通知；沒有任何站外管道時（家用站台的預設情況）不顯示，原設定照樣保留
  const hasExternal = hasExternalChannel(schedule)

  const submit = () => {
    if (save.isPending) return
    const quietInvalid = hasExternal && quiet && start === end
    const channelInvalid = digest && !channelAvailable
    setQuietError(quietInvalid)
    setChannelError(channelInvalid)
    if (quietInvalid) return document.getElementById("schedule-quiet-start")?.focus()
    if (channelInvalid) return document.getElementById("schedule-channel")?.focus()
    save.mutate({
      timezone: zone, quiet_start: quiet ? start : null, quiet_end: quiet ? end : null,
      digest_time: digest ? sendAt : null, digest_channel: channel,
    })
  }

  return (
    <form method="post"
      noValidate
      className="max-w-md space-y-5"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      {/* 時區只用來換算安靜時段與摘要時間；兩者都用不到時不顯示 */}
      {hasExternal || digest ? (
      <div className="space-y-1.5">
        <Label htmlFor="schedule-timezone">{t("timezone")}</Label>
        <select
          id="schedule-timezone"
          name="timezone"
          className={nativeSelectClass}
          value={zone}
          onChange={(event) => setZone(event.target.value)}
        >
          {zones.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      ) : null}

      {hasExternal ? (
      <div className="space-y-2">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <Label htmlFor="schedule-quiet">{t("quiet")}</Label>
          <Switch
            id="schedule-quiet"
            aria-describedby="schedule-quiet-help"
            checked={quiet}
            onCheckedChange={(checked) => {
              setQuiet(checked)
              setQuietError(false)
            }}
          />
        </div>
        <p id="schedule-quiet-help" className="text-sm text-muted-foreground">{t("quietHelp")}</p>
        {quiet ? (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="schedule-quiet-start">{t("start")}</Label>
              <Input
                id="schedule-quiet-start"
                className="tabular-nums"
                type="time"
                value={start}
                aria-invalid={quietError || undefined}
                aria-describedby={quietError ? "schedule-quiet-error" : undefined}
                onChange={(event) => {
                  setStart(event.target.value)
                  setQuietError(false)
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="schedule-quiet-end">{t("end")}</Label>
              <Input
                id="schedule-quiet-end"
                className="tabular-nums"
                type="time"
                value={end}
                aria-invalid={quietError || undefined}
                aria-describedby={quietError ? "schedule-quiet-error" : undefined}
                onChange={(event) => {
                  setEnd(event.target.value)
                  setQuietError(false)
                }}
              />
            </div>
          </div>
        ) : null}
        {quiet && quietError ? (
          <p id="schedule-quiet-error" role="alert" className="text-sm text-destructive">{t("differentTimes")}</p>
        ) : null}
      </div>
      ) : null}

      <div className="space-y-2">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <Label htmlFor="schedule-digest">{t("digest")}</Label>
          <Switch
            id="schedule-digest"
            aria-describedby="schedule-digest-help"
            checked={digest}
            onCheckedChange={(checked) => {
              setDigest(checked)
              setChannelError(false)
            }}
          />
        </div>
        <p id="schedule-digest-help" className="text-sm text-muted-foreground">{t(hasExternal ? "digestHelp" : "digestHelpInApp")}</p>
        {digest ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="schedule-digest-time">{t("digestTime")}</Label>
                <Input
                  id="schedule-digest-time"
                  className="tabular-nums"
                  type="time"
                  value={sendAt}
                  onChange={(event) => setSendAt(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="schedule-channel">{t("channel")}</Label>
                <select
                  id="schedule-channel"
                  className={nativeSelectClass}
                  value={channel}
                  aria-invalid={channelError || undefined}
                  aria-describedby={channelError ? "schedule-channel-error" : undefined}
                  onChange={(event) => {
                    setChannel(event.target.value as Channel)
                    setChannelError(false)
                  }}
                >
                  {!channelAvailable ? <option value={channel}>{t(`channels.${channel}`)} · {t("unavailable")}</option> : null}
                  {schedule.available_channels.map((value) => <option value={value} key={value}>{t(`channels.${value}`)}</option>)}
                </select>
              </div>
            </div>
            {channelError ? (
              <p id="schedule-channel-error" role="alert" className="text-sm text-destructive">{t("channelError")}</p>
            ) : null}
            {job.data?.stale ? <p className="text-sm text-warning" role="status">{t("schedulerStale")}</p> : null}
            {schedule.last_digest_on ? (
              <p className="text-sm text-muted-foreground tabular-nums">
                {t("lastChecked", { date: formatDate(schedule.last_digest_on, locale) })}
              </p>
            ) : null}
          </>
        ) : null}
      </div>

      <Button type="submit" disabled={save.isPending} aria-busy={save.isPending}>
        {t("save")}
      </Button>
    </form>
  )
}

function hasExternalChannel(schedule: Schedule) {
  return schedule.available_channels.some((value) => value !== "in_app")
}

export function NotificationSchedulePanel() {
  const t = useTranslations("notificationSchedule")
  const token = useAccessToken()
  const actor = useAuthStore((state) => state.user?.id)
  const query = useQuery({
    queryKey: scheduleKey(actor),
    queryFn: async (): Promise<Schedule> => (await apiFetch("/notifications/schedule", { accessToken: token })).json(),
    enabled: token !== null && !!actor,
  })
  return (
    <SettingsSection
      id="notification-schedule-title"
      title={t(query.data && !hasExternalChannel(query.data) ? "digest" : "title")}
    >
      <QueryBlock query={query} loadingRows={3} errorMessage={t("loadError")}>
        {(schedule) => <ScheduleForm key={actor} schedule={schedule} />}
      </QueryBlock>
    </SettingsSection>
  )
}
