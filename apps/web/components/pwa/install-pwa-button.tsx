"use client"
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Download } from "lucide-react"

import { Button } from "@/components/ui/button"

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

export function InstallPwaButton() {
  const t = useTranslations()
  const [evt, setEvt] = useState<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault()
      setEvt(e as BeforeInstallPromptEvent)
    }
    // 已經安裝（從這個按鈕或瀏覽器選單）後不再提供安裝。
    const installed = () => setEvt(null)
    window.addEventListener("beforeinstallprompt", handler)
    window.addEventListener("appinstalled", installed)
    return () => {
      window.removeEventListener("beforeinstallprompt", handler)
      window.removeEventListener("appinstalled", installed)
    }
  }, [])

  if (!evt) return null
  return (
    <Button
      size="icon"
      variant="outline"
      className="shrink-0 sm:h-9 sm:w-auto sm:px-3"
      onClick={async () => {
        // 瀏覽器的安裝提示只能用一次；不論接受、取消或失敗都收起按鈕，等瀏覽器下次再提供。
        try {
          await evt.prompt()
        } catch {
          // 提示已用過或被瀏覽器拒絕
        }
        setEvt(null)
      }}
    >
      <Download className="sm:hidden" aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">{t("pwa.install")}</span>
    </Button>
  )
}
