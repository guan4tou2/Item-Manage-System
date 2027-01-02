"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import {
  usePreferences,
  useUpdatePreferences,
} from "@/lib/preferences/use-preferences"

type ReportKind = "monthly" | "weekly"

/** 定期報表（Phase 31 月報、Phase 42 週報）：兩個獨立開關，改了就存。 */
export function ReportsPanel() {
  const t = useTranslations("settings.reports")
  const prefs = usePreferences()
  const update = useUpdatePreferences()
  const describe = useApiErrorMessage()

  async function onToggle(kind: ReportKind, checked: boolean) {
    const body =
      kind === "monthly"
        ? { report_monthly_enabled: checked }
        : { report_weekly_enabled: checked }
    try {
      await update.mutateAsync(body)
    } catch (error) {
      toast.error(describe(error, t("saveFailed")))
    }
  }

  return (
    <QueryBlock query={prefs} loadingRows={2} errorMessage={t("loadError")}>
      {(data) => (
        <div className="max-w-measure space-y-4">
          <div className="divide-y border-y">
            {(
              [
                ["monthly", data.report_monthly_enabled, t("toggleTitle"), t("toggleDescription")],
                ["weekly", data.report_weekly_enabled, t("weeklyTitle"), t("weeklyDescription")],
              ] as const
            ).map(([kind, enabled, title, description]) => (
              <div key={kind} className="flex items-center justify-between gap-4 py-3">
                <div className="space-y-0.5">
                  <Label htmlFor={`report-${kind}`}>{title}</Label>
                  <p id={`report-${kind}-hint`} className="text-sm text-muted-foreground">
                    {description}
                  </p>
                </div>
                <Switch
                  id={`report-${kind}`}
                  aria-describedby={`report-${kind}-hint`}
                  checked={enabled}
                  disabled={update.isPending}
                  onCheckedChange={(checked) => void onToggle(kind, checked)}
                />
              </div>
            ))}
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/reports">{t("historyLink")}</Link>
          </Button>
        </div>
      )}
    </QueryBlock>
  )
}
