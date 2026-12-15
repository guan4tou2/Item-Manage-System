import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { Suspense } from "react"
import { useTranslations } from "next-intl"

import { Skeleton } from "@/components/ui/skeleton"
import { ShoppingClient } from "./shopping-client"

export default function ShoppingPage() {
  const t = useTranslations("shopping")
  return (
    <PageFrame>
      <PageTitle>{t("title")}</PageTitle>
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <ShoppingClient />
      </Suspense>
    </PageFrame>
  )
}
