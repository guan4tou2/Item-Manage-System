import Link from "next/link"

import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { Suspense } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ShoppingClient } from "./shopping-client"

export default function ShoppingPage() {
  const t = useTranslations("shopping")
  const tn = useTranslations("nav")
  return (
    <PageFrame>
      <PageHeading title={t("title")}>
        <Button asChild variant="outline">
          <Link href={"/vouchers" as never}>{tn("vouchers")}</Link>
        </Button>
      </PageHeading>
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <ShoppingClient />
      </Suspense>
    </PageFrame>
  )
}
