import { SiteBrand } from "@/components/common/site-brand"
import { OfflineLookup } from "@/components/home/offline-lookup"
import Link from "next/link"
import { useTranslations } from "next-intl"

export default function OfflinePage() {
  const t = useTranslations()
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-canvas p-4 text-center sm:p-6 [overflow-wrap:anywhere]">
      <SiteBrand className="max-w-full print:hidden" />
      <h1 className="text-2xl font-semibold">{t("pwa.offline.title")}</h1>
      <p className="text-muted-foreground">
        {t("pwa.offline.body")}
      </p>
      <div className="w-full max-w-xl"><OfflineLookup fallback /></div>
      <Link href="/" className="underline">
        {t("pwa.offline.home")}
      </Link>
    </main>
  )
}
