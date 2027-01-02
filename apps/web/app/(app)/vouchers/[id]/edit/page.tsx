"use client"

import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"

import { BackLink } from "@/components/common/back-link"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { VoucherBlock } from "@/components/vouchers/voucher-block"
import { VoucherForm } from "@/components/vouchers/voucher-form"
import { useVoucher } from "@/lib/hooks/use-vouchers"

export default function EditVoucherPage() {
  const t = useTranslations("vouchers")
  const { id } = useParams<{ id: string }>()
  const query = useVoucher(id)
  return (
    <PageFrame width="form">
      <BackLink href={`/vouchers/${id}`}>{query.data?.name ?? t("title")}</BackLink>
      <PageTitle>{t("editTitle")}</PageTitle>
      <VoucherBlock id={id}>
        {(voucher) => voucher.can_edit
          ? <VoucherForm key={voucher.id} voucher={voucher} />
          : <p className="text-sm text-muted-foreground">{t("viewOnly", { username: voucher.owner_username })}</p>}
      </VoucherBlock>
    </PageFrame>
  )
}
