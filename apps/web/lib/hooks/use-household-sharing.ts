"use client"

import { useQueries } from "@tanstack/react-query"
import { useMemo } from "react"

import { getGroup, type GroupDetail, type GroupSummary } from "@/lib/api/groups"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"

import { STALE_TIME } from "./constants"
import { useGroups } from "./use-groups"

export interface HouseholdSharing {
  /** 目前登入的使用者 id。 */
  me: string
  /** 你可以把東西分享進去的家庭群組（擁有者、管理員、編輯者）。 */
  writable: GroupSummary[]
  /**
   * 新增最上層位置／分類時預設的共用對象：你是擁有者或管理員的那一個家庭群組。
   * 沒有、或不只一個時是 null（預設只有自己）。與伺服器省略 `household_id` 時的預設一致。
   */
  defaultShare: string | null
  /** 家庭群組的名稱；不在那個群組裡時是 undefined。 */
  groupName: (householdId: string | null | undefined) => string | undefined
  /** 家人的帳號名稱（用在「誰共用的」）；還沒讀到時是 undefined。 */
  memberName: (userId: string | null | undefined) => string | undefined
}

/** 定義在元件外：參照固定，useQueries 才會在資料沒變時沿用同一個結果。 */
function memberNames(results: { data?: GroupDetail }[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const result of results) {
    for (const member of result.data?.members ?? []) map.set(member.user_id, member.username)
  }
  return map
}

/**
 * 位置與分類以「最上層」為單位與家庭共用：一棵樹只有一個擁有者與一個共用範圍。
 * 這個 hook 提供管理頁標示「家庭共用／誰共用的」以及「與家庭共用」控制需要的資料。
 */
export function useHouseholdSharing(): HouseholdSharing {
  const me = useAuthStore((state) => state.user?.id ?? "")
  const token = useAccessToken()
  const groups = useGroups().data
  const names = useQueries({
    queries: (groups ?? []).map((group) => ({
      queryKey: ["groups", "detail", group.id],
      queryFn: () => getGroup(group.id, token),
      enabled: token !== null,
      staleTime: STALE_TIME,
    })),
    combine: memberNames,
  })
  return useMemo(() => {
    const managed = (groups ?? []).filter((group) => group.my_role === "owner" || group.my_role === "admin")
    return {
      me,
      defaultShare: managed.length === 1 ? (managed[0] as GroupSummary).id : null,
      writable: (groups ?? []).filter((group) => group.my_role !== "viewer"),
      groupName: (householdId) => (groups ?? []).find((group) => group.id === householdId)?.name,
      memberName: (userId) => (userId ? names.get(userId) : undefined),
    }
  }, [me, groups, names])
}
