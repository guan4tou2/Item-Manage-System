"use client"

import { useQuery } from "@tanstack/react-query"

import { apiFetch } from "@/lib/api/client"
import { useAccessToken } from "@/lib/auth/use-auth"

interface AiStatus {
  mode: string
  enabled: boolean
}

/**
 * 這個部署有沒有設定 AI（`GET /ai/status`）。
 *
 * 預設部署沒有 AI 金鑰：`enabled === false` 時，AI 入口一律收起，或只留一行
 * 「尚未設定」的說明，不顯示會失敗的按鈕。查不到狀態（`undefined`）時維持原樣，
 * 讓個別功能自己回報錯誤。
 */
export function useAiStatus(): { enabled: boolean | undefined; isPending: boolean } {
  const token = useAccessToken()
  const status = useQuery({
    queryKey: ["ai", "status"],
    queryFn: async (): Promise<AiStatus> => (await apiFetch("/ai/status", { accessToken: token })).json(),
    enabled: token !== null,
    staleTime: 5 * 60_000,
  })
  return { enabled: status.data?.enabled, isPending: status.isPending }
}
