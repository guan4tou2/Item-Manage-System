"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useRef } from "react"

import { NewGroupDialog } from "@/components/collaboration/new-group-dialog"
import { TransferRow } from "@/components/collaboration/transfer-card"
import { BlockError, QueryBlock } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useGroups } from "@/lib/hooks/use-groups"
import { useTransfers } from "@/lib/hooks/use-transfers"

/**
 * 家人共用：列出所屬的家庭群組（桌面是有欄位的列，手機是兩行的列），
 * 有物品轉移時才顯示轉移區塊（`?tab=transfers` 會捲到那裡）。
 */
export default function CollaborationPage() {
  const t = useTranslations()
  const searchParams = useSearchParams()
  const readOnly = useReadOnly()
  const groups = useGroups()
  const transfers = useTransfers()
  const userId = useAuthStore((state) => state.user?.id ?? "")
  const transfersRef = useRef<HTMLElement | null>(null)
  const wantsTransfers = searchParams.get("tab") === "transfers"
  const transferRows = transfers.data ?? []
  const hasGroups = (groups.data?.length ?? 0) > 0

  useEffect(() => {
    if (wantsTransfers && transferRows.length > 0) {
      transfersRef.current?.scrollIntoView({ block: "start" })
    }
  }, [wantsTransfers, transferRows.length])

  return (
    <PageFrame width="reading">
      <PageHeading title={t("collab.title")}>
        {/* 空白狀態自己有建立按鈕時，標題旁不重複同一個動作 */}
        {!readOnly && hasGroups ? <NewGroupDialog /> : null}
      </PageHeading>

      <section aria-labelledby="family-groups-heading" className="space-y-2">
        <h2 id="family-groups-heading" className="text-base font-semibold">
          {t("collab.groups.heading")}
        </h2>
        <QueryBlock
          query={groups}
          isEmpty={(rows) => rows.length === 0}
          empty={t("collab.groups.empty")}
          emptyAction={readOnly ? undefined : <NewGroupDialog />}
          loadingRows={2}
        >
          {(rows) => (
            <div>
              <div
                aria-hidden
                className="hidden grid-cols-[minmax(0,2fr)_8rem_6rem_minmax(0,1fr)] gap-4 px-2 pb-2 text-xs text-muted-foreground md:grid"
              >
                <span>{t("collab.groups.columns.name")}</span>
                <span>{t("collab.groups.columns.role")}</span>
                <span>{t("collab.groups.columns.members")}</span>
                <span>{t("collab.groups.columns.owner")}</span>
              </div>
              <ul role="list" className="divide-y border-y">
                {rows.map((group) => (
                  <li key={group.id}>
                    <Link
                      href={`/collaboration/groups/${group.id}` as never}
                      className="flex min-h-11 flex-col justify-center gap-0.5 rounded-sm px-2 py-2.5 hover:bg-accent/60 md:grid md:grid-cols-[minmax(0,2fr)_8rem_6rem_minmax(0,1fr)] md:items-center md:gap-4"
                    >
                      <span className="text-sm font-medium [overflow-wrap:anywhere]">{group.name}</span>
                      <span className="hidden text-sm md:block">{t(`collab.roles.${group.my_role}`)}</span>
                      <span className="hidden text-sm tabular-nums md:block">
                        {t("collab.groups.memberCount", { count: group.member_count })}
                      </span>
                      <span className="hidden text-sm text-muted-foreground [overflow-wrap:anywhere] md:block">
                        {group.owner_username}
                      </span>
                      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere] md:hidden">
                        {t("collab.groups.summary", {
                          role: t(`collab.roles.${group.my_role}`),
                          count: group.member_count,
                          owner: group.owner_username,
                        })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </QueryBlock>
      </section>

      {transferRows.length > 0 || transfers.isError ? (
        <section
          ref={transfersRef}
          id="transfers"
          aria-labelledby="transfers-heading"
          className="scroll-mt-(--ims-top-inset) space-y-2"
        >
          <h2 id="transfers-heading" className="text-base font-semibold">
            {t("collab.transfers.heading")}
          </h2>
          {transferRows.length > 0 ? (
            <ul role="list" className="divide-y border-y">
              {transferRows.map((row) => (
                <TransferRow key={row.id} row={row} currentUserId={userId} />
              ))}
            </ul>
          ) : (
            <BlockError
              message={t("collab.transfers.loadFailed")}
              error={transfers.error}
              onRetry={() => void transfers.refetch()}
              retrying={transfers.isFetching}
            />
          )}
        </section>
      ) : null}
    </PageFrame>
  )
}
