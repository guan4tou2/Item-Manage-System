"use client"

import { useTranslations } from "next-intl"
import type { ReactNode } from "react"

import { BlockError, QueryBlock } from "@/components/common/block-state"
import { parseApiError } from "@/lib/api/errors"
import type { Voucher } from "@/lib/api/vouchers"
import { useVoucher } from "@/lib/hooks/use-vouchers"

/** 家人刪除或收回分享後，不能再顯示先前讀到的條碼；連線失敗則保留，結帳時還能出示。 */
export function VoucherBlock({ id, children }: { id: string; children: (voucher: Voucher) => ReactNode }) {
  const t = useTranslations("vouchers")
  const query = useVoucher(id)
  if (query.isError && parseApiError(query.error).kind === "notFound") return <BlockError message={t("notFound")} />
  return <QueryBlock query={query}>{children}</QueryBlock>
}
