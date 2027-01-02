"use client"

import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"

import type { VoucherCode } from "@/lib/api/vouchers"
import { cn } from "@/lib/utils"

const SQUARE = new Set(["qrcode", "datamatrix", "azteccode"])

/**
 * 出示給店員掃的條碼：深色模式也固定白底黑線，四周留白，下方列出號碼可以手動輸入。
 * 號碼不符合該格式、畫不出來時只列號碼，並請使用者改出示原圖。
 */
export function CodeImage({ code }: { code: VoucherCode }) {
  const t = useTranslations("vouchers")
  const [svg, setSvg] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const square = SQUARE.has(code.format)

  useEffect(() => {
    setSvg(null)
    setFailed(false)
    if (code.format === "text") return
    let active = true
    void import("bwip-js")
      .then(({ default: bwipjs }) => {
        // 一維條碼只能放英數字；bwip-js 遇到中文不會報錯，而是畫出內容不符的條碼
        if (!square && code.format !== "pdf417" && !/^[\x20-\x7e]+$/.test(code.value)) throw new Error("not encodable")
        const drawn = bwipjs.toSVG({
          bcid: code.format, text: code.value, scale: 2, includetext: false,
          paddingwidth: square ? 4 : 10, paddingheight: 4, backgroundcolor: "FFFFFF",
          ...(square || code.format === "pdf417" ? {} : { height: 16 }),
          ...(code.format === "code93" ? { includecheck: true } : {}),
        })
        if (active) setSvg(drawn)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [code.format, code.value, square])

  return (
    <figure className="space-y-2 rounded-md border bg-white p-4 text-center text-black">
      {svg ? (
        <div
          role="img"
          aria-label={t("codeImage", { value: code.value })}
          className={cn("mx-auto [&>svg]:h-auto [&>svg]:w-full", square ? "max-w-56" : "max-w-sm")}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : null}
      <figcaption className="font-mono text-base tracking-wider [overflow-wrap:anywhere] select-all">{code.value}</figcaption>
      {failed ? <p className="text-sm">{t("codeFailed")}</p> : null}
    </figure>
  )
}
