"use client"

import { useLocale, useTranslations } from "next-intl"
import { useCallback } from "react"

import { formatBytes, mimeLabel, uploadRejection } from "./upload-error"

/**
 * 把伺服器拒絕上傳的原因寫成人看得懂的一句話：帶上伺服器說的大小上限與可接受的格式（RO-06）。
 * 不是上傳被拒（網路、權限…）時回傳 null，由呼叫端用原本的訊息。
 */
export function useUploadErrorMessage(): (error: unknown) => string | null {
  const t = useTranslations("items.upload")
  const locale = useLocale()
  return useCallback(
    (error: unknown) => {
      const rejection = uploadRejection(error)
      if (!rejection) return null
      if (rejection.kind === "empty") return t("empty")
      if (rejection.kind === "too_large") {
        return rejection.maxBytes === null ? t("tooLargeUnknown") : t("tooLarge", { limit: formatBytes(rejection.maxBytes) })
      }
      const labels = [...new Set(rejection.allowed.map(mimeLabel))]
      if (labels.length === 0) return t("typeUnknown")
      return t("type", { types: new Intl.ListFormat(locale, { type: "disjunction" }).format(labels) })
    },
    [t, locale],
  )
}
