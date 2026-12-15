"use client"

import { useEffect } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useGroups } from "@/lib/hooks/use-groups"
import { usePreferences, useUpdatePreferences } from "@/lib/preferences/use-preferences"

interface SharingProps {
  householdId?: string | null
  hideCost: boolean
  hideNotes: boolean
  onHousehold: (value: string | null) => void
  onHideCost: (value: boolean) => void
  onHideNotes: (value: boolean) => void
}

export function NewItemSharing({ householdId, hideCost, hideNotes, onHousehold, onHideCost, onHideNotes }: SharingProps) {
  const t = useTranslations()
  const groups = useGroups()
  const preferences = usePreferences()
  const update = useUpdatePreferences()
  const writable = groups.data?.filter((group) => group.my_role !== "viewer") ?? []
  const preference = preferences.data?.default_household_id
  const preferredHousehold = writable.find((group) => group.id === preference)?.id ?? null
  const selected = householdId === undefined ? preferredHousehold : householdId
  useEffect(() => {
    if (householdId === undefined && preferredHousehold) onHousehold(preferredHousehold)
  }, [householdId, onHousehold, preferredHousehold])

  return (
    <section className="space-y-3 rounded-md border p-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="create-item-household">{t("household.sharing")}</Label>
          <select id="create-item-household" className="block min-h-11 min-w-40 rounded-md border border-input bg-background px-3 text-sm"
            value={selected ?? "private"} onChange={(event) => onHousehold(event.target.value === "private" ? null : event.target.value)}>
            <option value="private">{t("household.private")}</option>
            {selected && !writable.some((group) => group.id === selected) ? (
              <option value={selected} disabled>{t("household.family")}</option>
            ) : null}
            {writable.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </div>
        <Button type="button" variant="outline" disabled={!preferences.data || update.isPending}
          onClick={() => update.mutate({ default_household_id: selected }, {
            onSuccess: () => toast.success(t("familyPlus.defaultSaved")),
            onError: () => toast.error(t("household.failed")),
          })}>{t("familyPlus.saveDefault")}</Button>
      </div>
      {selected ? (
        <div className="flex flex-wrap gap-4">
          <Label className="inline-flex min-h-11 items-center gap-2">
            <Checkbox checked={hideCost} onCheckedChange={(value) => onHideCost(value === true)} />
            {t("familyPlus.hideCost")}
          </Label>
          <Label className="inline-flex min-h-11 items-center gap-2">
            <Checkbox checked={hideNotes} onCheckedChange={(value) => onHideNotes(value === true)} />
            {t("familyPlus.hideNotes")}
          </Label>
        </div>
      ) : null}
    </section>
  )
}
