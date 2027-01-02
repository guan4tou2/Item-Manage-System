"use client"

import type { Route } from "next"
import Link from "next/link"
import { useTranslations } from "next-intl"

import { QueryBlock } from "@/components/common/block-state"
import { Button } from "@/components/ui/button"
import { useItems } from "@/lib/hooks/use-items"
import type { TreeFlatNode } from "@/lib/locations/tree"

const PREVIEW = 8

/**
 * 桌面的右欄：選到的位置裡直接放了什麼。
 * 手機沒有這一欄，同樣的內容從每一列的「⋯ › 查看物品」進到物品清單。
 */
export function LocationContents({
  node,
  childCount,
}: {
  node: TreeFlatNode | null
  childCount: number
}) {
  const t = useTranslations()
  if (!node) {
    return <p className="text-sm text-muted-foreground">{t("locations.contents.pick")}</p>
  }
  return <Contents node={node} childCount={childCount} />
}

function Contents({ node, childCount }: { node: TreeFlatNode; childCount: number }) {
  const t = useTranslations()
  const items = useItems({
    locationId: node.id,
    locationScope: "exact",
    perPage: PREVIEW,
    sort: "name_asc",
  })

  const parents = node.path.split(" / ").slice(0, -1).join(" › ")

  return (
    <section aria-labelledby="location-contents-title" className="space-y-4">
      <div className="space-y-1">
        {parents ? <p className="text-xs text-muted-foreground">{parents}</p> : null}
        <h2 id="location-contents-title" className="text-lg font-semibold [overflow-wrap:anywhere]">
          {node.name}
        </h2>
        {childCount > 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("locations.contents.children", { count: childCount })}
          </p>
        ) : null}
      </div>

      <QueryBlock query={items} loadingRows={3}>
        {(data) =>
          data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("locations.contents.empty")}</p>
          ) : (
          <div className="space-y-2">
            <ul className="divide-y border-y">
              {data.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/items/${item.id}` as Route}
                    className="flex min-h-11 items-center justify-between gap-3 px-1 text-sm hover:bg-muted/60"
                  >
                    <span className="min-w-0 truncate">{item.name}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{item.quantity}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {data.total > data.items.length ? (
              <p className="text-sm text-muted-foreground">
                {t("locations.contents.more", { count: data.total - data.items.length })}
              </p>
            ) : null}
          </div>
          )
        }
      </QueryBlock>

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href={`/items?location=${node.id}` as Route}>{t("locations.contents.allItems")}</Link>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href={`/locations/${node.id}/plan` as Route}>{t("locations.plan.title")}</Link>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href={`/locations/labels?ids=${node.id}` as Route}>{t("locations.tree.printLabel")}</Link>
        </Button>
      </div>
    </section>
  )
}
