"use client"

import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import type { Transfer } from "@/lib/api/transfers"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAcceptTransfer, useCancelTransfer, useRejectTransfer } from "@/lib/hooks/use-transfers"

/** 一筆物品轉移：物品、方向、附註；等待中的才有操作，其餘只留一行狀態文字。 */
export function TransferRow({ row, currentUserId }: { row: Transfer; currentUserId: string }) {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const accept = useAcceptTransfer()
  const reject = useRejectTransfer()
  const cancel = useCancelTransfer()
  const isIncoming = row.to_user_id === currentUserId
  const peer = isIncoming ? row.from_username : row.to_username
  const isPending = row.status === "pending"
  const busy = accept.isPending || reject.isPending || cancel.isPending
  const run = (mutation: typeof accept, doneKey: "accepted" | "rejected" | "cancelled") =>
    mutation.mutate(row.id, {
      onSuccess: () => toast.success(t(`collab.transfers.${doneKey}`, { name: row.item_name })),
      onError: (error) => toast.error(describe(error, t("collab.transfers.failed"))),
    })

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 py-2.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{row.item_name}</p>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {isIncoming
            ? t("collab.transfer.directionIncoming", { peer })
            : t("collab.transfer.directionOutgoing", { peer })}
          {row.message ? `　${row.message}` : ""}
        </p>
      </div>
      {isPending ? (
        <div className="flex flex-wrap gap-2">
          {isIncoming ? (
            <>
              <Button size="sm" variant="outline" onClick={() => run(reject, "rejected")} disabled={busy}>
                {t("collab.transfers.actions.reject")}
              </Button>
              <Button size="sm" onClick={() => run(accept, "accepted")} disabled={busy}>
                {t("collab.transfers.actions.accept")}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" onClick={() => run(cancel, "cancelled")} disabled={busy}>
              {t("collab.transfers.actions.cancel")}
            </Button>
          )}
        </div>
      ) : (
        <span className="text-sm text-muted-foreground">{t(`collab.transfers.status.${row.status}`)}</span>
      )}
    </li>
  )
}
