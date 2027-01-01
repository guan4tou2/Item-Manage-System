"use client"

import { useCallback, useEffect, useState } from "react"

import { getAuthOptions, type AuthOptions } from "@/lib/api/oauth"

export interface AuthOptionsState {
  /** loading：還在讀；ready：`options` 可用；failed：讀不到（伺服器或網路）。 */
  status: "loading" | "ready" | "failed"
  options: AuthOptions | null
  retry: () => void
}

/**
 * 登入／註冊頁的公開設定（啟用的外部登入、是否需要邀請）。
 * 登入頁讀不到時照舊只顯示使用者名稱與密碼；註冊頁需要知道是否採邀請制，讀不到時顯示重試。
 */
export function useAuthOptionsState(): AuthOptionsState {
  const [state, setState] = useState<Pick<AuthOptionsState, "status" | "options">>({
    status: "loading",
    options: null,
  })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    getAuthOptions()
      .then((options) => {
        if (active) setState({ status: "ready", options })
      })
      .catch(() => {
        if (active) setState({ status: "failed", options: null })
      })
    return () => {
      active = false
    }
  }, [attempt])

  const retry = useCallback(() => {
    setState({ status: "loading", options: null })
    setAttempt((current) => current + 1)
  }, [])

  return { ...state, retry }
}

/** 只要設定本身：讀取中或讀不到時回 null。 */
export function useAuthOptions(): AuthOptions | null {
  return useAuthOptionsState().options
}
