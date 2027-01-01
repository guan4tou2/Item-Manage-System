"use client"

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect } from "react"

import { BackLink } from "@/components/common/back-link"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { CategoriesPanel } from "@/components/taxonomy/categories-panel"
import { TagsPanel } from "@/components/taxonomy/tags-panel"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

const TABS = ["categories", "tags"] as const
type Tab = (typeof TABS)[number]

/** 分類與標籤。分頁放在網址（`?tab=tags`）；位置有自己的頁面 `/locations`。 */
export default function TaxonomyPage() {
  const t = useTranslations()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const requested = searchParams.get("tab")
  const tab: Tab = TABS.includes(requested as Tab) ? (requested as Tab) : "categories"

  // 舊版這一頁有「位置」分頁，連結導到位置頁。
  useEffect(() => {
    if (requested === "locations") router.replace("/locations")
  }, [requested, router])

  return (
    <PageFrame width="reading">
      <BackLink href="/settings">{t("nav.settings")}</BackLink>
      <PageHeading title={t("taxonomy.title")}>
        <Button asChild variant="outline">
          <Link href="/locations">{t("taxonomy.goLocations")}</Link>
        </Button>
      </PageHeading>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          const params = new URLSearchParams(searchParams.toString())
          if (next === "categories") params.delete("tab")
          else params.set("tab", next)
          const query = params.toString()
          router.replace(`${pathname}${query ? `?${query}` : ""}` as never, { scroll: false })
        }}
      >
        <TabsList>
          <TabsTrigger value="categories">{t("taxonomy.tabs.categories")}</TabsTrigger>
          <TabsTrigger value="tags">{t("taxonomy.tabs.tags")}</TabsTrigger>
        </TabsList>
        <TabsContent value="categories">
          <CategoriesPanel />
        </TabsContent>
        <TabsContent value="tags">
          <TagsPanel />
        </TabsContent>
      </Tabs>
    </PageFrame>
  )
}
