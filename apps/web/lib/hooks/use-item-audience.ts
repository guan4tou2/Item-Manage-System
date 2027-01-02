"use client"

import { usePreferences } from "@/lib/preferences/use-preferences"

import { useGroups } from "./use-groups"

export type AudienceReason = "chosen" | "place" | "unplaced" | "private"

export interface ItemAudience {
  /** 看得到的家庭；null＝只有自己；undefined＝還不知道（家庭群組沒讀到），交給伺服器決定。 */
  household: string | null | undefined
  householdName?: string
  reason: AudienceReason
  /** 有可以分享的家庭；沒有時不必提「誰看得到」。 */
  canShare: boolean
}

/**
 * 新物品給誰看：自己選過就照選的，否則跟著位置走。
 * 規則與伺服器的 `default_household_for_item` 相同，這裡只是在儲存前先告訴使用者結果。
 */
export function useItemAudience(
  locationId: number | null | undefined,
  locations: ReadonlyArray<{ id: number; household_id?: string | null }>,
  chosen?: string | null,
): ItemAudience {
  const preferred = usePreferences().data?.default_household_id
  const writable = useGroups().data?.filter((group) => group.my_role !== "viewer")
  const shareable = (id: string | null | undefined) =>
    id && (!writable || writable.some((group) => group.id === id)) ? id : null

  let household: string | null | undefined
  let reason: AudienceReason
  if (chosen !== undefined) {
    household = chosen
    reason = "chosen"
  } else if (locationId != null) {
    const place = locations.find((entry) => entry.id === locationId)
    household = place ? shareable(place.household_id) : undefined
    reason = household ? "place" : "private"
  } else {
    household = writable && (shareable(preferred) ?? (writable.length === 1 ? writable[0]!.id : null))
    reason = household ? "unplaced" : "private"
  }
  return {
    household,
    householdName: writable?.find((group) => group.id === household)?.name,
    reason,
    canShare: Boolean(writable?.length),
  }
}
