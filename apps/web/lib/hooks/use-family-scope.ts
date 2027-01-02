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
 * 位置與分類預設屬於各自的帳號；最上層設為「與家庭共用」後，整棵樹家人才看得到
 * （沒有自動合併）。標籤仍是個人的。這個 hook 讓管理頁知道使用者在不在家庭群組裡，
 * 在的話才需要說明共用的規則。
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
