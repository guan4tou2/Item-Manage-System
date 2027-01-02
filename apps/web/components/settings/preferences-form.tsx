"use client"
import { useLocale, useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { CheckForUpdate } from "@/components/pwa/service-worker-provider"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { CURRENCIES, formatCurrency, type Currency } from "@/lib/format/currency"
import type { PreferencesUpdate } from "@/lib/preferences/types"
import { useAiStatus } from "@/components/ai/use-ai-status"
import { usePreferences, useUpdatePreferences } from "@/lib/preferences/use-preferences"

/** 偏好：每個選項改了就存，失敗時說明原因並回到伺服器的值。 */
export function PreferencesForm() {
  const t = useTranslations()
  const locale = useLocale()
  const prefs = usePreferences()
  const update = useUpdatePreferences()
  const describe = useApiErrorMessage()
  const ai = useAiStatus()
  const [aiSharing, setAiSharing] = useState<boolean | null>(null)

  const save = async (body: PreferencesUpdate, saved = t("settings.preferences.saved")) => {
    try {
      await update.mutateAsync(body)
      toast.success(saved)
      return true
    } catch (error) {
      toast.error(describe(error, t("settings.preferences.saveFailed")))
      return false
    }
  }

  const onAiSharingChange = async (enabled: boolean) => {
    setAiSharing(enabled)
    const ok = await save(
      { ai_data_sharing_enabled: enabled },
      enabled ? t("settings.preferences.aiSharingOn") : t("settings.preferences.aiSharingOff"),
    )
    // 失敗回滾為伺服器值（下一次 render 由 prefs 提供）
    if (!ok) setAiSharing(null)
  }

  return (
    <QueryBlock query={prefs} loadingRows={4}>
      {(data) => {
        const currency: string = data.currency ?? "TWD"
        const aiSharingEnabled = aiSharing ?? data.ai_data_sharing_enabled ?? false
        return (
          <div className="space-y-6">
            <div className="max-w-md space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="pref-theme">{t("settings.preferences.theme")}</Label>
                <Select
                  value={data.theme ?? "system"}
                  onValueChange={(theme) => void save({ theme: theme as "system" | "light" | "dark" })}
                >
                  <SelectTrigger id="pref-theme"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="system">{t("theme.system")}</SelectItem>
                    <SelectItem value="light">{t("theme.light")}</SelectItem>
                    <SelectItem value="dark">{t("theme.dark")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pref-language">{t("settings.preferences.language")}</Label>
                <Select
                  value={data.language ?? "zh-TW"}
                  onValueChange={(language) => void save({ language: language as "zh-TW" | "en" })}
                >
                  <SelectTrigger id="pref-language"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="zh-TW">{t("locale.zh-TW")}</SelectItem>
                    <SelectItem value="en">{t("locale.en")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pref-currency">{t("settings.preferences.currency")}</Label>
                <Select
                  value={currency}
                  onValueChange={(code) => void save({ currency: code as Currency })}
                >
                  <SelectTrigger id="pref-currency" aria-describedby="pref-currency-hint"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((code) => (
                      <SelectItem key={code} value={code}>
                        {t(`currency.${code}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p id="pref-currency-hint" className="text-sm text-muted-foreground">
                  {t("settings.preferences.currencyHint")}{" "}
                  <span data-testid="currency-preview" className="tabular-nums">
                    {formatCurrency(1200, currency, locale)}
                  </span>
                </p>
              </div>
            </div>

            <SettingsSection id="pref-ai-title" title={t("settings.preferences.aiSharing")}>
              <div className="flex max-w-measure items-start justify-between gap-4">
                <Label htmlFor="ai-data-sharing" className="text-sm font-normal leading-normal text-muted-foreground">
                  {t("settings.preferences.aiSharingHint", {
                    provider: ai.provider ?? t("settings.preferences.aiProviderUnknown"),
                  })}
                </Label>
                <Switch
                  id="ai-data-sharing"
                  aria-labelledby="pref-ai-title"
                  checked={aiSharingEnabled}
                  onCheckedChange={(checked) => void onAiSharingChange(checked)}
                />
              </div>
            </SettingsSection>

            <SettingsSection id="pref-update-title" title={t("settings.preferences.appUpdate")}>
              <CheckForUpdate />
            </SettingsSection>
          </div>
        )
      }}
    </QueryBlock>
  )
}
