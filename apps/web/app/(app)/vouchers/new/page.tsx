"use client"

import { useTranslations } from "next-intl"

import { BackLink } from "@/components/common/back-link"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { ViewerNotice } from "@/components/common/viewer-notice"
import { VoucherForm } from "@/components/vouchers/voucher-form"
import { useReadOnly } from "@/lib/auth/use-readonly"

export default function NewVoucherPage() {
  const t = useTranslations("vouchers")
  const readOnly = useReadOnly()
  return (
    <PageFrame width="form">
      <BackLink href="/vouchers">{t("title")}</BackLink>
      <PageTitle>{t("add")}</PageTitle>
      {readOnly ? <ViewerNotice backHref="/vouchers" backLabel={t("title")} /> : <VoucherForm />}
    </PageFrame>
  )
}
