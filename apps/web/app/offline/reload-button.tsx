"use client"

import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"

/**
 * 離線備援頁的「重新載入」。這一頁是 service worker 在導覽失敗時回的內容，網址列仍是原本要去的
 * 頁面，所以重新載入就是再試一次原本的頁面。
 */
export function ReloadButton() {
  const t = useTranslations("pwa.offline")
  return <Button onClick={() => window.location.reload()}>{t("reload")}</Button>
}
