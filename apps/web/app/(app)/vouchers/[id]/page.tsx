"use client"

import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"

import { BackLink } from "@/components/common/back-link"
import { PageFrame } from "@/components/common/page-frame"
import { VoucherBlock } from "@/components/vouchers/voucher-block"
import { VoucherDetail } from "@/components/vouchers/voucher-detail"

export default function VoucherPage() {
  const t = useTranslations("vouchers")
  const { id } = useParams<{ id: string }>()
  return (
    <PageFrame width="form">
      <BackLink href="/vouchers">{t("title")}</BackLink>
      <VoucherBlock id={id}>{(voucher) => <VoucherDetail voucher={voucher} />}</VoucherBlock>
    </PageFrame>
  )
}
