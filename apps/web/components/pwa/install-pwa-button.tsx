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
    window.addEventListener("beforeinstallprompt", handler)
    return () => window.removeEventListener("beforeinstallprompt", handler)
  }, [])

  if (!evt) return null
  return (
    <Button
      size="icon"
      variant="outline"
      className="shrink-0 sm:h-9 sm:w-auto sm:px-3"
      onClick={async () => {
        await evt.prompt()
        setEvt(null)
      }}
    >
      <Download className="sm:hidden" aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">{t("pwa.install")}</span>
    </Button>
  )
}
