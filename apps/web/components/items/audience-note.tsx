"use client"

import { useTranslations } from "next-intl"

import type { ItemAudience } from "@/lib/hooks/use-item-audience"

/** 儲存前說清楚誰會看得到；沒有家庭可以分享時不顯示（DESIGN.md §7.6）。 */
export function AudienceNote({ audience, onChange }: { audience: ItemAudience; onChange?: () => void }) {
  const t = useTranslations("household.audience")
  if (!audience.canShare || audience.household === undefined) return null
  const group = audience.householdName ?? ""
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-muted-foreground" data-testid="item-audience">
      <span className="[overflow-wrap:anywhere]">
        {audience.household === null
          ? t("private")
          : audience.reason === "unplaced"
            ? t("unplaced", { group })
            : t("shared", { group })}
      </span>
      {onChange ? (
        <button
          type="button"
          onClick={onChange}
          className="inline-flex min-h-11 items-center rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6"
        >
          {t("change")}
        </button>
      ) : null}
    </p>
  )
}
