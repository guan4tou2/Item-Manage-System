"use client"

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"

import { EditableOnly } from "@/components/common/editable-only"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api/client"
import { listDeletedItems, restoreItem } from "@/lib/api/items"
import { useAccessToken, useCurrentUser } from "@/lib/auth/use-auth"

export default function ItemTrashPage() {
  const t = useTranslations("items.trash")
  const listT = useTranslations("items.list")
  const token = useAccessToken()
  const user = useCurrentUser()
  const client = useQueryClient()
  const [page, setPage] = useState(1)
  const trash = useQuery({
    queryKey: ["items", "trash", user?.id, page],
    queryFn: () => listDeletedItems(page, token),
    enabled: Boolean(token && user),
  })
  const restore = useMutation({
    mutationFn: (itemId: string) => restoreItem(itemId, token),
    onSuccess: async () => {
      if (page > 1 && trash.data?.items.length === 1) setPage(page - 1)
      await Promise.all(
        ["items", "stats", "tags", "tags-with-counts", "locations", "categories"].map(
          (key) => client.invalidateQueries({ queryKey: [key] }),
        ),
      )
      toast.success(t("restored"))
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 404) {
        void trash.refetch()
        toast.error(t("alreadyRestored"))
      } else {
        toast.error(t("restoreFailed"))
      }
    },
  })
  const totalPages = trash.data ? Math.max(1, Math.ceil(trash.data.total / trash.data.per_page)) : 1

  return (
    <PageFrame width="reading">
      <Button asChild variant="link" className="px-0">
        <Link href="/items">{t("back")}</Link>
      </Button>
      <PageTitle>{t("title")}</PageTitle>
      {trash.isError ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-destructive">{t("loadFailed")}</p>
          <Button variant="outline" disabled={trash.isFetching} onClick={() => void trash.refetch()}>
            {listT("retry")}
          </Button>
        </div>
      ) : null}
      {trash.isPending ? (
        <div role="status" aria-label={t("loading")}>
          <Skeleton className="h-28" />
        </div>
      ) : null}
      {trash.data?.items.length ? (
        <ul className="divide-y rounded-lg border">
          {trash.data.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="wrap-anywhere text-sm font-medium">{item.name}</p>
                <p className="wrap-anywhere text-sm text-muted-foreground">
                  <span className="tabular-nums">{t("quantity", { count: item.quantity })}</span>
                  {item.location ? ` · ${item.location.path}` : null}
                </p>
              </div>
              <EditableOnly>
                <Button
                  variant="outline"
                  aria-label={t("restoreNamed", { name: item.name })}
                  disabled={restore.isPending}
                  onClick={() => restore.mutate(item.id)}
                >
                  {restore.isPending && restore.variables === item.id ? t("restoring") : t("restore")}
                </Button>
              </EditableOnly>
            </li>
          ))}
        </ul>
      ) : trash.data && !trash.isError && page <= totalPages ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">{t("empty")}</p>
      ) : null}
      {page > totalPages && trash.data ? <p>{listT("pageUnavailable")}</p> : null}
      {page > 1 || totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="tabular-nums">{listT("page", { page, total: totalPages })}</span>
          <div className="flex gap-2">
            <Button
              variant="outline" disabled={page <= 1 || restore.isPending}
              onClick={() => setPage(Math.min(page - 1, totalPages))}
            >
              {listT("previousPage")}
            </Button>
            <Button
              variant="outline" disabled={page >= totalPages || restore.isPending}
              onClick={() => setPage(page + 1)}
            >
              {listT("nextPage")}
            </Button>
          </div>
        </div>
      ) : null}
    </PageFrame>
  )
}
