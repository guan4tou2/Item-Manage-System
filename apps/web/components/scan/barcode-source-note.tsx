"use client"

import { useTranslations } from "next-intl"

import { safeSourceUrl, type SuggestionSource } from "@/lib/scan/barcode-suggestion"

const ODBL_URL = "https://opendatacommons.org/licenses/odbl/1-0/"

interface Props {
  source: SuggestionSource
  sourceUrl?: string | null
  /** 旁邊已經寫出來源名稱時（例如表單的帶入提示）可省略「來源：…」這一行。 */
  showLabel?: boolean
}

export function useSourceLabel(): (source: SuggestionSource) => string {
  const t = useTranslations()
  return (source) =>
    source === "history"
      ? t("barcodeLookup.source.history")
      : source === "openfoodfacts"
        ? t("scan.external.sourceNames.openfoodfacts")
        : source === "openlibrary"
          ? t("scan.external.sourceNames.openlibrary")
          : source
}

/**
 * 建議值的來源標註（DESIGN.md §7.2：外部資料使用文字來源標籤）。
 * Open Food Facts 依 ODbL 要求標示出處與授權，並連回來源頁。
 */
export function BarcodeSourceNote({ source, sourceUrl, showLabel = true }: Props) {
  const t = useTranslations()
  const label = useSourceLabel()
  const page = safeSourceUrl(sourceUrl)
  const linkClass =
    "underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {showLabel ? (
        <p data-testid="barcode-external-source">
          {t("barcodeLookup.source.label", { source: label(source) })}
        </p>
      ) : null}
      {source === "openfoodfacts" ? (
        <p data-testid="barcode-attribution">
          {t("barcodeLookup.attribution.openfoodfacts")}{" "}
          <a href={ODBL_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {t("barcodeLookup.attribution.license")}
          </a>
          {page ? (
            <>
              {" · "}
              <a href={page} target="_blank" rel="noopener noreferrer" className={linkClass}>
                {t("barcodeLookup.attribution.viewSource")}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
      {source === "openlibrary" ? (
        <p data-testid="barcode-attribution">
          {t("barcodeLookup.attribution.openlibrary")}
          {page ? (
            <>
              {" "}
              <a href={page} target="_blank" rel="noopener noreferrer" className={linkClass}>
                {t("barcodeLookup.attribution.viewSource")}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}
