"use client"

import { useEffect, useState } from "react"

import { getAuthOptions, type AuthOptions } from "@/lib/api/oauth"

/**
 * 登入／註冊頁的公開設定（啟用的外部登入、是否需要邀請）。
 * 讀不到時回 null：頁面照舊只顯示帳號密碼表單。
 */
export function useAuthOptions(): AuthOptions | null {
  const [options, setOptions] = useState<AuthOptions | null>(null)
  useEffect(() => {
    let active = true
    getAuthOptions()
      .then((value) => {
        if (active) setOptions(value)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  return options
}
