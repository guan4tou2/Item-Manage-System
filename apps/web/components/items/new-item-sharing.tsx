"use client"

import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useGroups } from "@/lib/hooks/use-groups"
import { usePreferences, useUpdatePreferences } from "@/lib/preferences/use-preferences"

interface SharingProps {
  /** 目前的分享對象：使用者選的，或表單依位置與偏好算出的預設。 */
  householdId: string | null
  /** 對象來自位置的共用範圍，不是使用者選的：在控制項旁說明。 */
  fromLocation?: boolean
  hideCost: boolean
  hideNotes: boolean
  onHousehold: (value: string | null) => void
  onHideCost: (value: boolean) => void
  onHideNotes: (value: boolean) => void
}

export function NewItemSharing({ householdId: selected, fromLocation = false, hideCost, hideNotes, onHousehold, onHideCost, onHideNotes }: SharingProps) {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const groups = useGroups()
  const preferences = usePreferences()
  const update = useUpdatePreferences()
  const writable = groups.data?.filter((group) => group.my_role !== "viewer") ?? []
  const preference = preferences.data?.default_household_id
  const sharedGroup = fromLocation ? writable.find((group) => group.id === selected)?.name : undefined

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="create-item-household">{t("household.sharing")}</Label>
          <select
            id="create-item-household"
            className="block min-h-11 min-w-40 rounded-md border border-input bg-background px-3 text-base sm:text-sm"
            value={selected ?? "private"}
            aria-describedby={sharedGroup ? "create-item-household-reason" : undefined}
            onChange={(event) => onHousehold(event.target.value === "private" ? null : event.target.value)}
          >
            <option value="private">{t("household.private")}</option>
            {selected && !writable.some((group) => group.id === selected) ? (
              <option value={selected} disabled>{t("household.family")}</option>
            ) : null}
            {writable.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </div>
        {fromLocation || selected === (preference ?? null) ? null : (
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
      {sharedGroup ? (
        <p id="create-item-household-reason" className="max-w-measure text-sm text-muted-foreground">
          {t("household.fromLocation", { group: sharedGroup })}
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
