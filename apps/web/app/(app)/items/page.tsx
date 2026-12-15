import { Suspense } from "react"
import { PageFrame } from "@/components/common/page-frame"
import { Skeleton } from "@/components/ui/skeleton"
import { ItemsListClient } from "./items-list-client"

export default function ItemsPage() {
  return (
    <PageFrame>
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <ItemsListClient />
      </Suspense>
    </PageFrame>
  )
}
