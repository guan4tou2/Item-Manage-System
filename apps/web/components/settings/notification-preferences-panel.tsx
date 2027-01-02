"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { Fragment } from "react"

import { QueryBlock } from "@/components/common/block-state"
import { ConfirmAction } from "@/components/settings/confirm-action"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { useServerHasExternalChannels } from "@/components/settings/use-channel-status"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import type { NotificationPreferencesResponse } from "@/lib/api/notification-preferences"
import {
  useNotificationPreferences,
  useResetNotificationPreferences,
  useUpdateNotificationPreferences,
} from "@/lib/hooks/use-notification-preferences"

type PreferenceType = NotificationPreferencesResponse["types"][number]

const GROUP_ORDER = ["items", "collab", "system"] as const

/**
 * 每種通知要送到哪些管道。
 *
 * 只列出這個帳號現在收得到的管道；還沒連結的管道不佔欄位，頁尾用一句話帶到「通知管道」。
 * 桌面與平板是一張矩陣表（列＝類型、欄＝管道），手機每種通知一組開關。
 */
export function NotificationPreferencesPanel() {
  const t = useTranslations("settings.notificationPreferences")
  const query = useNotificationPreferences()
  const update = useUpdateNotificationPreferences()
  const reset = useResetNotificationPreferences()
  const serverHasChannels = useServerHasExternalChannels()

  return (
    <QueryBlock query={query} loadingRows={6} errorMessage={t("loadError")}>
      {(data) => {
        const channels = data.channels.filter((channel) => data.channel_availability[channel])
        // 伺服器一個站外管道都沒設時（家用站台的預設情況），不提「還有管道可以連結」
        const hasUnavailable = serverHasChannels === true && channels.length < data.channels.length
        const groups = GROUP_ORDER.map((id) => ({
          id,
          types: data.types.filter((type) => type.group === id),
        })).filter((group) => group.types.length > 0)

        const typeLabel = (type: PreferenceType) => t(`typeLabels.${type.key}`)
        const renderSwitch = (type: PreferenceType, channel: string) => (
          <Switch
            aria-label={t("toggleAria", { type: typeLabel(type), channel: t(`channelLabels.${channel}`) })}
            checked={data.matrix[type.key]?.[channel] ?? false}
            disabled={type.locked}
            onCheckedChange={(enabled) => update.mutate([{ type: type.key, channel, enabled }])}
          />
        )
        const locked = (type: PreferenceType) =>
          type.locked ? <span className="text-xs text-muted-foreground">{t("locked")}</span> : null

        return (
          <SettingsSection
            id="notification-types-title"
            title={t("title")}
            description={t("description")}
            actions={
              data.has_custom ? (
                <ConfirmAction
                  trigger={
                    <Button size="sm" variant="outline" disabled={reset.isPending}>
                      {t("reset")}
                    </Button>
                  }
                  title={t("resetTitle")}
                  body={t("resetBody")}
                  confirmLabel={t("resetConfirm")}
                  cancelLabel={t("cancel")}
                  onConfirm={() => reset.mutate()}
                />
              ) : null
            }
          >
            {/* 桌面與平板：矩陣表 */}
            <div className="hidden md:block" data-testid="preferences-matrix">
              <table className={channels.length > 1 ? "w-full max-w-3xl text-sm" : "w-full max-w-md text-sm"}>
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t("typeColumn")}
                    </th>
                    {channels.map((channel) => (
                      <th scope="col" key={channel} className="w-28 py-2 pr-4 font-medium">
                        {t(`channelLabels.${channel}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <Fragment key={group.id}>
                      <tr>
                        <th
                          scope="colgroup"
                          colSpan={channels.length + 1}
                          className="pb-1 pt-5 text-left text-xs font-semibold text-muted-foreground"
                        >
                          {t(`groups.${group.id}`)}
                        </th>
                      </tr>
                      {group.types.map((type) => (
                        <tr key={type.key} className="border-b">
                          <th scope="row" className="py-2 pr-4 text-left font-medium">
                            <span className="flex flex-wrap items-baseline gap-x-2">
                              {typeLabel(type)}
                              {locked(type)}
                            </span>
                          </th>
                          {channels.map((channel) => (
                            <td key={channel} className="pr-4">
                              {/* 觸控平板也用這張表：label 把可點範圍撐到 44px 高 */}
                              <label className="inline-flex min-h-11 items-center">{renderSwitch(type, channel)}</label>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 手機：每種通知一組開關 */}
            <div className="space-y-6 md:hidden" data-testid="preferences-list">
              {groups.map((group) => (
                <div key={group.id} className="space-y-1">
                  <h3 className="text-xs font-semibold text-muted-foreground">{t(`groups.${group.id}`)}</h3>
                  <div className="divide-y border-y">
                    {group.types.map((type) => (
                      <fieldset key={type.key} className="py-2">
                        <legend className="float-left flex w-full flex-wrap items-baseline gap-x-2 pt-1 text-sm font-medium">
                          {typeLabel(type)}
                          {locked(type)}
                        </legend>
                        <div className="clear-both flex flex-wrap gap-x-6">
                          {channels.map((channel) => (
                            <label key={channel} className="flex min-h-11 items-center gap-2 text-sm">
                              {renderSwitch(type, channel)}
                              <span aria-hidden>{t(`channelLabels.${channel}`)}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {hasUnavailable ? (
              <p className="text-sm text-muted-foreground">
                {t("moreChannels")}{" "}
                <Link className="text-primary underline underline-offset-4" href="/settings/channels">
                  {t("moreChannelsLink")}
                </Link>
              </p>
            ) : null}
          </SettingsSection>
        )
      }}
    </QueryBlock>
  )
}
