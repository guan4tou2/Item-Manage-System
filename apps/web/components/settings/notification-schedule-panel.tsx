"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"

import type { components } from "@ims/api-types"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { apiFetch, getApiErrorDetail } from "@/lib/api/client"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useJobStatus } from "@/lib/hooks/use-job-status"

type Schedule = components["schemas"]["NotificationScheduleRead"]
type ScheduleWrite = components["schemas"]["NotificationScheduleWrite"]
type Channel = ScheduleWrite["digest_channel"]
const scheduleKey = (actor: string | undefined) => ["notification-schedule", actor]

function ScheduleForm({ schedule }: { schedule: Schedule }) {
  const t = useTranslations("notificationSchedule")
  const token = useAccessToken()
  const actor = useAuthStore((state) => state.user?.id)
  const qc = useQueryClient()
  const [quiet, setQuiet] = useState(schedule.quiet_start != null)
  const [start, setStart] = useState(schedule.quiet_start ?? "22:00")
  const [end, setEnd] = useState(schedule.quiet_end ?? "07:00")
  const [digest, setDigest] = useState(schedule.digest_time != null)
  const [sendAt, setSendAt] = useState(schedule.digest_time ?? "08:00")
  const [channel, setChannel] = useState<Channel>(schedule.digest_channel ?? "in_app")
  const [zone, setZone] = useState(schedule.timezone ?? "Asia/Taipei")
  const job = useJobStatus("notification-digest")
  const save = useMutation({
    mutationFn: async (fields: ScheduleWrite): Promise<Schedule> => (await apiFetch("/notifications/schedule", {
      method: "PUT", body: JSON.stringify(fields), accessToken: token,
    })).json(),
    onSuccess: (value) => qc.setQueryData(scheduleKey(actor), value),
  })
  const channelAvailable = schedule.available_channels.includes(channel)
  const error = getApiErrorDetail(save.error)
  const quietInvalid = quiet && start === end

  return (
    <form className="space-y-5" onSubmit={(event) => {
      event.preventDefault()
      if (quietInvalid || (digest && !channelAvailable)) return
      save.mutate({
        timezone: zone.trim(), quiet_start: quiet ? start : null, quiet_end: quiet ? end : null,
        digest_time: digest ? sendAt : null, digest_channel: channel,
      })
    }}>
      <Label className="block max-w-sm space-y-2">
        <span>{t("timezone")}</span>
        <Input name="timezone" className="h-11" autoComplete="off" maxLength={64} required value={zone}
          onChange={(event) => setZone(event.target.value)} aria-describedby="notification-zone-hint" />
      </Label>
      <p className="text-sm text-muted-foreground" id="notification-zone-hint">{t("timezoneHelp")}</p>
      <fieldset className="space-y-2">
        <legend className="sr-only">{t("quiet")}</legend>
        <Label className="flex min-h-11 items-center gap-2">
          <Checkbox checked={quiet} onCheckedChange={(checked) => setQuiet(checked === true)} />
          {t("quiet")}
        </Label>
        <p className="text-sm text-muted-foreground">{t("quietHelp")}</p>
        {quiet ? (
          <div className="grid max-w-sm grid-cols-2 gap-3">
            <Label className="block space-y-2">
              <span>{t("start")}</span>
              <Input className="h-11 tabular-nums" type="time" required value={start} onChange={(event) => setStart(event.target.value)} />
            </Label>
            <Label className="block space-y-2">
              <span>{t("end")}</span>
              <Input className="h-11 tabular-nums" type="time" required value={end} onChange={(event) => setEnd(event.target.value)} />
            </Label>
          </div>
        ) : null}
        {quietInvalid ? <p className="text-sm text-destructive">{t("differentTimes")}</p> : null}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="sr-only">{t("digest")}</legend>
        <Label className="flex min-h-11 items-center gap-2">
          <Checkbox checked={digest} onCheckedChange={(checked) => setDigest(checked === true)} />
          {t("digest")}
        </Label>
        <p className="text-sm text-muted-foreground">{t("digestHelp")}</p>
        {digest ? (
          <>
            <div className="grid max-w-sm grid-cols-2 gap-3">
              <Label className="block space-y-2">
                <span>{t("digestTime")}</span>
                <Input className="h-11 tabular-nums" type="time" required value={sendAt} onChange={(event) => setSendAt(event.target.value)} />
              </Label>
              <Label className="block space-y-2">
                <span>{t("channel")}</span>
                <select className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm" value={channel}
                  onChange={(event) => setChannel(event.target.value as Channel)}>
                  {!channelAvailable ? <option value={channel}>{t(`channels.${channel}`)} · {t("unavailable")}</option> : null}
                  {schedule.available_channels.map((value) => <option value={value} key={value}>{t(`channels.${value}`)}</option>)}
                </select>
              </Label>
            </div>
            {job.data?.stale ? <p className="text-sm text-muted-foreground" role="status">{t("schedulerStale")}</p> : null}
            {schedule.last_digest_on ? (
              <p className="text-sm text-muted-foreground tabular-nums">{t("lastChecked", { date: schedule.last_digest_on })}</p>
            ) : null}
          </>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={save.isPending || quietInvalid || (digest && !channelAvailable)}>
          {t(save.isPending ? "saving" : "save")}
        </Button>
        {save.isSuccess ? <span className="text-sm" role="status">{t("saved")}</span> : null}
        {save.isError ? <span className="text-sm text-destructive" role="alert">{t(error === "digest_channel_unavailable" ? "channelError" : "saveError")}</span> : null}
      </div>
    </form>
  )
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
    <Card>
      <CardHeader><CardTitle className="text-base">{t("title")}</CardTitle></CardHeader>
      <CardContent>
        {query.isPending ? <Skeleton className="h-24 w-full" aria-label={t("loading")} /> : null}
        {query.isError ? (
          <div className="space-y-2" role="alert">
            <p className="text-sm">{t("loadError")}</p>
            <Button variant="outline" type="button" onClick={() => void query.refetch()}>{t("retry")}</Button>
          </div>
        ) : null}
        {query.data ? <ScheduleForm key={actor} schedule={query.data} /> : null}
      </CardContent>
    </Card>
  )
}
