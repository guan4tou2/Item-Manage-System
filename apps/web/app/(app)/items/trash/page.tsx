"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { formatQuantity } from "@/lib/format/quantity"
import { useTranslations } from "next-intl"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { BackLink } from "@/components/common/back-link"
import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"
import { EditableOnly } from "@/components/common/editable-only"
import { ListRow, RowList } from "@/components/common/list-row"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { isApiError } from "@/lib/api/client"
import { listDeletedItems, purgeItem, restoreItem } from "@/lib/api/items"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken, useCurrentUser } from "@/lib/auth/use-auth"

export default function ItemTrashPage() {
  const t = useTranslations("items.trash")
  const listT = useTranslations("items.list")
  const navT = useTranslations("nav")
  const describe = useApiErrorMessage()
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
    mutationFn: (item: { id: string; name: string }) => restoreItem(item.id, token),
    onSuccess: async (_data, item) => {
      if (page > 1 && trash.data?.items.length === 1) setPage(page - 1)
      await Promise.all(
        ["items", "stats", "tags", "tags-with-counts", "locations", "categories"].map(
          (key) => client.invalidateQueries({ queryKey: [key] }),
        ),
      )
      toast.success(t("restored", { name: item.name }))
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 404) {
        void trash.refetch()
        toast.error(t("alreadyRestored"))
      } else {
        toast.error(describe(error, t("restoreFailed")))
      }
    },
  })
  /** 要永久刪除的物品；有值時開著確認對話框。 */
  const [purging, setPurging] = useState<{ id: string; name: string } | null>(null)
  // 關閉確認後：取消時回到那一列的按鈕；刪掉之後那一列不在了，改到頁面標題（N-08）
  const purgeTrigger = useRef<HTMLButtonElement | null>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const focusTitle = () => {
    const title = pageRef.current?.querySelector("h1")
    if (!title) return
    title.tabIndex = -1
    title.classList.add("outline-hidden")
    title.focus({ preventScroll: true })
  }
  const purge = useMutation({
    mutationFn: (item: { id: string; name: string }) => purgeItem(item.id, token),
    onSuccess: async (_data, item) => {
      purgeTrigger.current = null
      setPurging(null)
      if (page > 1 && trash.data?.items.length === 1) setPage(page - 1)
      await client.invalidateQueries({ queryKey: ["items"] })
      toast.success(t("purged", { name: item.name }))
    },
    onError: (error) => {
      setPurging(null)
      if (isApiError(error) && error.status === 404) {
        void trash.refetch()
        toast.error(t("alreadyRestored"))
      } else {
        toast.error(describe(error, t("purgeFailed")))
      }
    },
  })
  const busy = restore.isPending || purge.isPending
  const totalPages = trash.data ? Math.max(1, Math.ceil(trash.data.total / trash.data.per_page)) : 1

  return (
    <PageFrame width="reading">
      <BackLink href="/items">{navT("items")}</BackLink>
      <div ref={pageRef}>
        <PageHeading title={t("title")} />
      </div>
      {trash.isPending ? (
        <BlockLoading rows={4} label={t("loading")} />
      ) : !trash.data ? (
        <BlockError message={t("loadFailed")} error={trash.error} onRetry={() => void trash.refetch()} retrying={trash.isFetching} />
      ) : (
        <>
          {trash.isError ? (
            <BlockError message={t("loadFailed")} error={trash.error} onRetry={() => void trash.refetch()} retrying={trash.isFetching} />
          ) : null}
          {page > totalPages ? (
            <BlockEmpty
              action={<Button variant="outline" onClick={() => setPage(totalPages)}>{listT("returnToPage", { page: totalPages })}</Button>}
            >
              {listT("pageUnavailable")}
            </BlockEmpty>
          ) : trash.data.items.length === 0 ? (
            <BlockEmpty>{t("empty")}</BlockEmpty>
          ) : (
            <RowList aria-label={t("title")}>
              {trash.data.items.map((item) => (
                <ListRow
                  key={item.id}
                  title={item.name}
                  subtitle={[
                    item.location?.path,
                    item.owner_id === user?.id ? null : t("sharedBy", { username: item.owner_username }),
                  ].filter(Boolean).join(t("separator"))}
                  value={<span className="tabular-nums">{formatQuantity(item.quantity, item.unit)}</span>}
                  actions={
                    <EditableOnly>
                      <Button
                        variant="outline"
                        aria-label={t("restoreNamed", { name: item.name })}
                        aria-busy={(restore.isPending && restore.variables?.id === item.id) || undefined}
                        disabled={busy}
                        onClick={() => restore.mutate({ id: item.id, name: item.name })}
                      >
                        {t("restore")}
                      </Button>
                      {/* 無法復原的動作才用確認對話框，並寫出是哪一件（RO-18）；別人建立的只能還原 */}
                      {item.owner_id === user?.id ? <Button
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        aria-label={t("purgeNamed", { name: item.name })}
                        disabled={busy}
                        onClick={(event) => {
                          purgeTrigger.current = event.currentTarget
                          setPurging({ id: item.id, name: item.name })
                        }}
                      >
                        {t("purge")}
                      </Button> : null}
                    </EditableOnly>
                  }
                />
              ))}
            </RowList>
          )}
          {totalPages > 1 ? (
            <nav aria-label={t("pagination")} className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
              <span className="tabular-nums">{listT("page", { page, total: totalPages })}</span>
              <div className="flex gap-2">
                <Button
                  variant="outline" size="sm" disabled={page <= 1 || restore.isPending}
                  onClick={() => setPage(Math.min(page - 1, totalPages))}
                >
                  {listT("previousPage")}
                </Button>
                <Button
                  variant="outline" size="sm" disabled={page >= totalPages || restore.isPending}
                  onClick={() => setPage(page + 1)}
                >
                  {listT("nextPage")}
                </Button>
              </div>
            </nav>
          ) : null}
        </>
      )}
      <AlertDialog open={purging !== null} onOpenChange={(open) => { if (!open && !purge.isPending) setPurging(null) }}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const trigger = purgeTrigger.current
            if (trigger?.isConnected && !trigger.disabled) trigger.focus()
            else focusTitle()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="[overflow-wrap:anywhere]">{t("purgeTitle", { name: purging?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("purgeBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={purge.isPending}>{t("purgeCancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={purge.isPending}
              onClick={(event) => {
                // 等伺服器回應後才關：失敗時要看得到原因
                event.preventDefault()
                if (purging) purge.mutate(purging)
              }}
            >
              {t("purgeConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageFrame>
  )
}
