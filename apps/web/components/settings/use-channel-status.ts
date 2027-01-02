"use client"

import { useQuery } from "@tanstack/react-query"

import { getChannelStatus } from "@/lib/api/channels"
import { useAccessToken } from "@/lib/auth/use-auth"

/**
 * 這台伺服器有沒有設定任何站外通知管道（Email、瀏覽器推播、LINE、Telegram）。
 * 家用站台通常一個都沒設，那是預設情況：畫面不該提到使用者無法連結的管道。
 * 還不知道（載入中或失敗）時回 undefined，呼叫端當成「沒有」處理，不顯示多餘的提示。
 */
export function useServerHasExternalChannels(): boolean | undefined {
  const token = useAccessToken()
  const status = useQuery({
    queryKey: ["channels", "status"],
    queryFn: () => getChannelStatus(token),
    enabled: token !== null,
    staleTime: 60_000,
  })
  if (!status.data) return undefined
  const { email_configured, web_push_configured, line_configured, telegram_configured } = status.data
  return Boolean(email_configured || web_push_configured || line_configured || telegram_configured)
}
