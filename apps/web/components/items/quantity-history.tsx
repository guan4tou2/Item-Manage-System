"use client"

import { useQuery } from "@tanstack/react-query"
import { useLocale, useTranslations } from "next-intl"

import { BlockError, BlockLoading } from "@/components/common/block-state"
import { listQuantityLogs, type QuantityLogRead } from "@/lib/api/items"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatDateTime } from "@/lib/format/date"

type Translate = ReturnType<typeof useTranslations>

const BATCH_REASONS: Record<string, string> = {
  add: "batchAdd",
  update: "batchUpdate",
  delete: "batchDelete",
  consume: "batchConsume",
  fefo: "batchConsume",
}

/** 伺服器給的是穩定代碼（`inventory:use`、`batch:add`、`stocktake`…）；這裡換成看得懂的原因。 */
export function quantityReason(t: Translate, log: Pick<QuantityLogRead, "reason_code" | "detail">): string {
  const code = log.reason_code ?? ""
  const [head, tail = ""] = code.split(":")
  if (head === "inventory") {
    if (tail === "waste") return t("items.history.reasons.waste")
    return t.has(`inventory.reasons.${tail}` as never) ? t(`inventory.reasons.${tail}` as never) : t("items.history.reasons.adjusted")
  }
  if (head === "batch") return t(`items.history.reasons.${BATCH_REASONS[tail] ?? "batch"}` as never)
  if (head === "stocktake") {
    return log.detail ? t("items.history.reasons.stocktakeNamed", { name: log.detail }) : t("items.history.reasons.stocktake")
  }
  // 使用者自己填的原因原樣顯示；沒有原因的是在編輯頁直接改數量
  if (head === "other" && log.detail) return log.detail
  return t("items.history.reasons.edited")
}

/** 這件物品的數量紀錄：誰、什麼時候、為什麼、加減多少、之後剩多少（RO-14）。 */
export function QuantityHistory({ itemId, unit }: { itemId: string; unit?: string | null }) {
  const t = useTranslations()
  const locale = useLocale()
  const token = useAccessToken()
  const logs = useQuery({
    queryKey: ["items", itemId, "quantity-logs"],
    queryFn: () => listQuantityLogs(itemId, token),
    enabled: token !== null,
  })

  if (logs.isPending) return <BlockLoading rows={3} label={t("items.history.loading")} />
  if (logs.isError) {
    return (
      <BlockError
        message={t("items.history.loadFailed")}
        error={logs.error}
        onRetry={() => void logs.refetch()}
        retrying={logs.isFetching}
      />
    )
  }
  if (logs.data.length === 0) return <p className="text-sm text-muted-foreground">{t("items.history.empty")}</p>

  return (
    <ul className="divide-y text-sm" aria-label={t("items.history.title")} data-testid="quantity-history">
      {logs.data.map((log) => {
        const delta = log.delta ?? log.new_quantity - log.old_quantity
        return (
          <li key={log.id} className="flex items-baseline justify-between gap-4 py-2">
            <div className="min-w-0">
              <p className="[overflow-wrap:anywhere]">{quantityReason(t, log)}</p>
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {log.username ?? t("items.history.unknownActor")}
                {" · "}
                {formatDateTime(log.created_at, locale)}
              </p>
            </div>
            <p className="shrink-0 text-right tabular-nums">
              <span className="font-medium">
                {delta > 0 ? "+" : delta < 0 ? "−" : ""}
                {Math.abs(delta).toLocaleString(locale)}
              </span>
              <span className="ml-2 text-xs text-muted-foreground">
                {t("items.history.after", { quantity: log.new_quantity.toLocaleString(locale), unit: unit ?? "" }).trim()}
              </span>
            </p>
          </li>
        )
      })}
    </ul>
  )
}
