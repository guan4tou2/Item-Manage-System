"use client"

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import dynamic from "next/dynamic"
import { useTranslations } from "next-intl"


// 掃描引擎（原生 BarcodeDetector／@zxing/browser）僅存在於瀏覽器環境，
// 保持 client-only 動態載入以免進 server bundle。
const QrScannerView = dynamic(
  () =>
    import("@/components/scan/qr-scanner-view").then((m) => ({
      default: m.QrScannerView,
    })),
  { ssr: false },
)

export default function ScanPage() {
  const t = useTranslations()
  return (
    <PageFrame>

      <PageTitle>{t("nav.scan")}</PageTitle>
      <p className="text-sm text-muted-foreground">
        {t("scan.instruction")}
      </p>
      <p className="text-sm text-muted-foreground">{t("einvoice.scanHint")}</p>

      <QrScannerView />
    </PageFrame>
  )
}
