"use client"

import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useGroups } from "@/lib/hooks/use-groups"
import type { AudienceReason } from "@/lib/hooks/use-item-audience"
import { usePreferences, useUpdatePreferences } from "@/lib/preferences/use-preferences"

interface SharingProps {
  /** 目前的分享對象：使用者選的，或表單依位置與偏好算出的預設。 */
  householdId: string | null
  /** 為什麼是這個對象；不是使用者自己選的時候在控制項旁說明。 */
  reason: AudienceReason
  hideCost: boolean
  hideNotes: boolean
  onHousehold: (value: string | null) => void
  onHideCost: (value: boolean) => void
  onHideNotes: (value: boolean) => void
}

export function NewItemSharing({ householdId: selected, reason, hideCost, hideNotes, onHousehold, onHideCost, onHideNotes }: SharingProps) {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const groups = useGroups()
  const preferences = usePreferences()
  const update = useUpdatePreferences()
  const writable = groups.data?.filter((group) => group.my_role !== "viewer") ?? []
  const preference = preferences.data?.default_household_id
  const group = writable.find((entry) => entry.id === selected)?.name
  const explanation = group && reason === "place"
    ? t("household.fromLocation", { group })
    : group && reason === "unplaced" ? t("household.fromUnplaced", { group }) : undefined

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="create-item-household">{t("household.sharing")}</Label>
          <select
            id="create-item-household"
            className="block min-h-11 min-w-40 rounded-md border border-input bg-background px-3 text-base sm:text-sm"
            value={selected ?? "private"}
            aria-describedby={explanation ? "create-item-household-reason" : undefined}
            onChange={(event) => onHousehold(event.target.value === "private" ? null : event.target.value)}
          >
            <option value="private">{t("household.private")}</option>
            {selected && !writable.some((group) => group.id === selected) ? (
              <option value={selected} disabled>{t("household.family")}</option>
            ) : null}
            {writable.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </div>
        {/* 只有一個家庭時不必選預設；有好幾個時，沒選位置的物品會用這裡存的 */}
        {writable.length < 2 || reason === "place" || selected === (preference ?? null) ? null : (
          <Button
            type="button"
            variant="ghost"
            disabled={!preferences.data || update.isPending}
            onClick={() => update.mutate({ default_household_id: selected }, {
              onSuccess: () => toast.success(t("familyPlus.defaultSaved")),
              onError: (error) => toast.error(describe(error, t("household.failed"))),
            })}
          >
            {t("familyPlus.saveDefault")}
          </Button>
        )}
      </div>
      {explanation ? (
        <p id="create-item-household-reason" className="max-w-measure text-sm text-muted-foreground">
          {explanation}
        </p>
      ) : null}
      {selected ? (
        <div className="flex flex-wrap gap-x-6">
          <Label className="inline-flex min-h-11 items-center gap-2 font-normal">
            <Checkbox checked={hideCost} onCheckedChange={(value) => onHideCost(value === true)} />
            {t("familyPlus.hideCost")}
          </Label>
          <Label className="inline-flex min-h-11 items-center gap-2 font-normal">
            <Checkbox checked={hideNotes} onCheckedChange={(value) => onHideNotes(value === true)} />
            {t("familyPlus.hideNotes")}
          </Label>
        </div>
      ) : null}
    </div>
  )
}
