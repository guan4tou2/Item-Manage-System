"use client"

import dynamic from "next/dynamic"
import { useTranslations } from "next-intl"

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { Skeleton } from "@/components/ui/skeleton"

function ScannerLoading() {
  const t = useTranslations()
  return (
    <div role="status" className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-8">
      <span className="sr-only">{t("scan.camera.starting")}</span>
      <Skeleton aria-hidden className="aspect-[4/3] w-full rounded-lg lg:aspect-square" />
      <Skeleton aria-hidden className="h-11 w-full" />
    </div>
  )
}

// 掃描引擎（原生 BarcodeDetector／@zxing/browser）僅存在於瀏覽器環境，
// 保持 client-only 動態載入以免進 server bundle；載入期間先畫出同樣的版面。
const QrScannerView = dynamic(
  () =>
    import("@/components/scan/qr-scanner-view").then((m) => ({
      default: m.QrScannerView,
    })),
  { ssr: false, loading: () => <ScannerLoading /> },
)

export default function ScanPage() {
  const t = useTranslations()
  return (
    <PageFrame>
      <PageTitle>{t("nav.scan")}</PageTitle>
      <QrScannerView />
    </PageFrame>
  )
}
