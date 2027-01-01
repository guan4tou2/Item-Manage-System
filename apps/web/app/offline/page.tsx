import { SiteBrand } from "@/components/common/site-brand"
import { OfflineLookup } from "@/components/home/offline-lookup"
import Link from "next/link"
import { useTranslations } from "next-intl"

import { ReloadButton } from "./reload-button"

export default function OfflinePage() {
  const t = useTranslations()
  return (
    <main className="flex min-h-dvh flex-col items-center bg-canvas px-4 pt-8 pb-10 [overflow-wrap:anywhere] sm:py-12">
      <div className="flex w-full max-w-xl flex-col gap-4">
        <SiteBrand className="mb-2 max-w-full text-lg print:hidden" />
        <h1 className="text-2xl font-semibold">{t("pwa.offline.title")}</h1>
        <p className="max-w-measure text-sm text-muted-foreground">{t("pwa.offline.body")}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">
          <ReloadButton />
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-sm px-1 text-sm text-primary underline underline-offset-4"
          >
            {t("pwa.offline.home")}
          </Link>
        </div>
        <OfflineLookup fallback />
      </div>
    </main>
  )
}
