"use client"

import { useEffect } from "react"

/** 出示條碼時不要讓螢幕自己變暗；瀏覽器不支援就照原本的設定。切走再回來會重新要求。 */
export function useScreenAwake(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return
    let lock: WakeLockSentinel | null = null
    let stopped = false
    const request = async () => {
      if (stopped || document.visibilityState !== "visible") return
      try {
        const next = await navigator.wakeLock.request("screen")
        if (stopped) void next.release()
        else lock = next
      } catch {
        // 省電模式會拒絕，不影響出示
      }
    }
    void request()
    document.addEventListener("visibilitychange", request)
    return () => {
      stopped = true
      document.removeEventListener("visibilitychange", request)
      void lock?.release().catch(() => undefined)
    }
  }, [active])
}
