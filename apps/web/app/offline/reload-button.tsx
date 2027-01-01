"use client"

import { useTranslations } from "next-intl"
import { useEffect } from "react"

import { Button } from "@/components/ui/button"

const ATTEMPTS_KEY = "ims.offlineAutoReload"
/** 同一個網址最多自動重新載入幾次；超過後只留手動的「重新載入」，避免伺服器半好半壞時一直閃。 */
const MAX_AUTO_RELOADS = 3
const PROBE_INTERVAL_MS = 10_000

/** 這個網址已經自動重新載入幾次（只算目前這個網址）。 */
function autoReloads(): number {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ATTEMPTS_KEY) ?? "null") as
      | { url: string; count: number }
      | null
    return saved?.url === window.location.href ? saved.count : 0
  } catch {
    return 0
  }
}

function rememberAutoReload() {
  try {
    sessionStorage.setItem(
      ATTEMPTS_KEY,
      JSON.stringify({ url: window.location.href, count: autoReloads() + 1 }),
    )
  } catch {
    // 不能用 sessionStorage 時不計次
  }
}

/**
 * 離線備援頁的「重新載入」。這一頁是 service worker 在導覽失敗時回的內容，網址列仍是原本要去的
 * 頁面，所以重新載入就是再試一次原本的頁面。
 *
 * 除了手動按鈕，連線恢復時會自動重試（RO-30：原本要使用者自己想到重新整理）：
 * 收到 `online` 事件、分頁回到前景，以及每 10 秒一次，先用 HEAD 確認伺服器真的有回應才重新載入。
 * 直接開 `/offline` 這個網址時不自動重新載入（重新載入還是同一頁）。
 */
export function ReloadButton() {
  const t = useTranslations("pwa.offline")

  useEffect(() => {
    if (window.location.pathname === "/offline") return
    let stopped = false
    let probing = false

    async function probe() {
      if (stopped || probing || !navigator.onLine || document.hidden) return
      if (autoReloads() >= MAX_AUTO_RELOADS) return
      probing = true
      try {
        // HEAD 不經過 service worker 的導覽備援，能分辨伺服器是否真的回應。
        const res = await fetch(window.location.href, { method: "HEAD", cache: "no-store" })
        if (!stopped && res.ok) {
          stopped = true
          rememberAutoReload()
          window.location.reload()
        }
      } catch {
        // 還是連不上，下次再試
      } finally {
        probing = false
      }
    }

    const onWake = () => void probe()
    window.addEventListener("online", onWake)
    document.addEventListener("visibilitychange", onWake)
    const timer = window.setInterval(onWake, PROBE_INTERVAL_MS)
    return () => {
      stopped = true
      window.removeEventListener("online", onWake)
      document.removeEventListener("visibilitychange", onWake)
      window.clearInterval(timer)
    }
  }, [])

  return <Button onClick={() => window.location.reload()}>{t("reload")}</Button>
}
