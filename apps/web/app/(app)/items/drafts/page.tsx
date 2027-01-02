import { Suspense } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"

import { BackLink } from "@/components/common/back-link"
import { BlockLoading } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { Button } from "@/components/ui/button"

import { DraftsClient } from "./drafts-client"

export default function DraftsPage() {
  const t = useTranslations()
  return (
    <PageFrame width="reading">
      <BackLink href="/items">{t("nav.items")}</BackLink>
      <PageHeading title={t("ai.drafts.title")}>
        <Button asChild variant="outline">
          <Link href="/items/new">{t("ai.drafts.backToNew")}</Link>
        </Button>
      </PageHeading>

      <Suspense fallback={<BlockLoading rows={3} />}>
        <DraftsClient />
      </Suspense>
    </PageFrame>
  )
}
