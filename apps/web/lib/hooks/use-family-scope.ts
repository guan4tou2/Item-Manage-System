"use client"

import { useAuthStore } from "@/lib/auth/auth-store"
import type { GroupSummary } from "@/lib/api/groups"

import { useGroups } from "./use-groups"

export interface FamilyScope {
  /** 目前登入的帳號名稱。 */
  username: string
  /** 你是成員、但不是擁有者的家庭群組（有的話取第一個）。 */
  memberOf: GroupSummary | null
  /** 你擁有、而且還有其他成員的家庭群組。 */
  owned: GroupSummary | null
}

/**
 * 位置、分類、標籤目前屬於各自的帳號，不隨家庭群組共用。
 * 這個 hook 讓管理頁說清楚「你正在編輯誰的那一份」，家庭成員才不會以為自己在改全家的設定。
 */
export function useFamilyScope(): FamilyScope {
  const username = useAuthStore((state) => state.user?.username ?? "")
  const groups = useGroups().data ?? []
  return {
    username,
    memberOf: groups.find((group) => !group.is_owner) ?? null,
    owned: groups.find((group) => group.is_owner && group.member_count > 1) ?? null,
  }
}
