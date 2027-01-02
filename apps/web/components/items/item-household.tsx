"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"

import { SharePreviewDialog, type SharePreviewRequest } from "@/components/items/share-preview-dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useGroups } from "@/lib/hooks/use-groups"
import { useItem, useUpdateItem } from "@/lib/hooks/use-items"
import { useLocations } from "@/lib/hooks/use-locations"

interface ItemHouseholdProps {
  itemId: string
  householdId: string | null
  editable: boolean
}

interface SharingFields {
  household_id: string | null
  hide_cost: boolean
  hide_notes: boolean
}

export function ItemHousehold({ itemId, householdId, editable }: ItemHouseholdProps) {
  const t = useTranslations("household")
  const tp = useTranslations("familyPlus")
  const p = useTranslations("sharePreview")
  const describe = useApiErrorMessage()
  const groups = useGroups()
  const update = useUpdateItem(itemId)
  const item = useItem(itemId)
  const locations = useLocations()
  const [draft, setDraft] = useState<Partial<SharingFields>>({})
  const [request, setRequest] = useState<SharePreviewRequest | null>(null)
  const assigned = groups.data?.find((group) => group.id === householdId)
  const writable = groups.data?.filter((group) => group.my_role !== "viewer") ?? []
  const current = {
    household_id: householdId,
    hide_cost: item.data?.hide_cost ?? false,
    hide_notes: item.data?.hide_notes ?? false,
  }
  const proposed = { ...current, ...draft }
  // 新物品跟著位置走；之後改了位置或分享而不一致時，只說明、不自動改
  const place = locations.data?.find((entry) => entry.id === item.data?.location?.id)
  const mismatch = !place || Boolean(place.household_id) === Boolean(householdId)
    ? null : t(householdId ? "placePrivate" : "placeMismatch")
  const changed = proposed.household_id !== current.household_id || proposed.hide_cost !== current.hide_cost || proposed.hide_notes !== current.hide_notes

  async function save(body: SharingFields, version?: string) {
    await update.mutateAsync(version ? { body, ifMatch: version } : body)
    setDraft({})
    toast.success(t("saved"))
  }

  function preview() {
    if (proposed.household_id) {
      setRequest({
        household_id: proposed.household_id,
        item_ids: [itemId],
        hide_cost: proposed.hide_cost,
        hide_notes: proposed.hide_notes,
      })
    } else if (changed) {
      void save(proposed, item.data?.updated_at).catch((error) => toast.error(describe(error, t("failed"))))
    }
  }

  // 目前的分享狀態已經寫在物品名稱下方；不能改的人不需要這一段
  if (!editable) return null
  return (
    <section className="space-y-3">
      <Label htmlFor="item-household" className="block font-semibold">{t("sharing")}</Label>
      <>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={proposed.household_id ?? "private"} disabled={update.isPending || groups.isLoading || groups.isError}
              onValueChange={(value) => setDraft((current) => ({ ...current, household_id: value === "private" ? null : value }))}>
              <SelectTrigger id="item-household" className="min-w-36 sm:w-auto"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="private">{t("private")}</SelectItem>
                {householdId && !writable.some((group) => group.id === householdId) ? (
                  <SelectItem value={householdId} disabled>{assigned?.name ?? t("family")}</SelectItem>
                ) : null}
                {writable.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {groups.isError ? (
              <Button type="button" variant="outline" onClick={() => void groups.refetch()}>{t("retry")}</Button>
            ) : groups.data?.length === 0 ? (
              <Button asChild variant="ghost"><Link href="/collaboration">{t("manage")}</Link></Button>
            ) : null}
          </div>
          {mismatch ? <p className="max-w-measure text-sm text-muted-foreground">{mismatch}</p> : null}
          {proposed.household_id ? (
            <div className="flex flex-wrap gap-x-6">
              <Label className="inline-flex min-h-11 items-center gap-2 font-normal">
                <Checkbox checked={proposed.hide_cost} disabled={update.isPending}
                  onCheckedChange={(value) => setDraft((current) => ({ ...current, hide_cost: value === true }))} />
                {tp("hideCost")}
              </Label>
              <Label className="inline-flex min-h-11 items-center gap-2 font-normal">
                <Checkbox checked={proposed.hide_notes} disabled={update.isPending}
                  onCheckedChange={(value) => setDraft((current) => ({ ...current, hide_notes: value === true }))} />
                {tp("hideNotes")}
              </Label>
            </div>
          ) : null}
          
          {proposed.household_id || changed ? (
            <Button type="button" variant="outline" onClick={preview} disabled={update.isPending || Boolean(
              proposed.household_id && !writable.some((group) => group.id === proposed.household_id),
            )}>
              {proposed.household_id ? p("open") : p("savePrivate")}
            </Button>
          ) : null}
          <SharePreviewDialog
            request={request} onClose={() => setRequest(null)} submitting={update.isPending}
            confirmation={changed ? "share" : "close"}
            onConfirm={async (data) => {
              if (request && changed) {
                const version = data.items[0]?.updated_at
                if (!version) throw new Error("missing share preview version")
                await save({
                  household_id: request.household_id,
                  hide_cost: request.hide_cost ?? false,
                  hide_notes: request.hide_notes ?? false,
                }, version)
              }
              setRequest(null)
            }}
          />
      </>
    </section>
  )
}
