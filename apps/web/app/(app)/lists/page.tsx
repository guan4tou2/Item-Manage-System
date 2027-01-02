"use client"

import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"

import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"
import { EditableOnly } from "@/components/common/editable-only"
import { ListRow, RowList } from "@/components/common/list-row"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { NewListDialog } from "@/components/lists/new-list-dialog"
import { Button } from "@/components/ui/button"
import type { ListKind } from "@/lib/api/lists"
import { formatCurrency } from "@/lib/format/currency"
import { formatDateRange } from "@/lib/format/date"
import { useLists } from "@/lib/hooks/use-lists"

const KINDS: ListKind[] = ["travel", "shopping", "collection", "generic"]

export default function ListsPage() {
  const t = useTranslations()
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const query = useLists()
  const all = query.data?.items ?? []
  // 只列出真的有清單的類型；類型放在網址，重新整理後還在
  const kinds = KINDS.filter((kind) => all.some((row) => row.kind === kind))
  const paramKind = params.get("kind") as ListKind | null
  const filter = paramKind && kinds.includes(paramKind) ? paramKind : "all"
  const rows = filter === "all" ? all : all.filter((row) => row.kind === filter)

  function setFilter(next: ListKind | "all") {
    const search = new URLSearchParams(params.toString())
    if (next === "all") search.delete("kind")
    else search.set("kind", next)
    const text = search.toString()
    router.replace((text ? `${pathname}?${text}` : pathname) as never, { scroll: false })
  }

  return (
    <PageFrame width="reading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>{t("lists.title")}</PageTitle>
        <EditableOnly>
          <NewListDialog />
        </EditableOnly>
      </div>

      {kinds.length > 1 ? (
        <div role="group" aria-label={t("lists.filter.label")} className="flex flex-wrap gap-2">
          {(["all", ...kinds] as const).map((kind) => (
            <Button key={kind} type="button" size="sm" aria-pressed={filter === kind}
              variant={filter === kind ? "secondary" : "outline"} onClick={() => setFilter(kind)}>
              {kind === "all" ? t("lists.filter.all") : t(`lists.kind.${kind}`)}
            </Button>
          ))}
        </div>
      ) : null}

      {query.isPending ? <BlockLoading rows={4} /> : null}
      {query.isError ? <BlockError error={query.error} onRetry={() => void query.refetch()} /> : null}
      {query.isSuccess && all.length === 0 ? (
        <BlockEmpty action={<EditableOnly><NewListDialog label={t("lists.empty.cta")} /></EditableOnly>}>
          {t("lists.empty.title")}
        </BlockEmpty>
      ) : null}
      {rows.length ? (
        <RowList>
          {rows.map((row) => (
            <ListRow
              key={row.id}
              href={`/lists/${row.id}`}
              title={row.title}
              subtitle={[
                t(`lists.kind.${row.kind as ListKind}`),
                row.start_date || row.end_date ? formatDateRange(row.start_date, row.end_date, locale) : null,
                row.budget !== null ? t("lists.detail.budget", { amount: formatCurrency(row.budget, "TWD", locale) }) : null,
              ].filter(Boolean).join(" · ")}
              value={t("lists.detail.progress", { done: row.done_count, count: row.entry_count })}
            />
          ))}
        </RowList>
      ) : null}
    </PageFrame>
  )
}
