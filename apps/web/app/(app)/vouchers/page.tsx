"use client"

import { ChevronDown, Plus } from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useState } from "react"

import { QueryBlock } from "@/components/common/block-state"
import { EditableOnly } from "@/components/common/editable-only"
import { ListRow, RowList } from "@/components/common/list-row"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { Button } from "@/components/ui/button"
import { ExpiryText } from "@/components/vouchers/expiry-text"
import type { Voucher } from "@/lib/api/vouchers"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useVouchers } from "@/lib/hooks/use-vouchers"
import { cn } from "@/lib/utils"

function Rows({ rows }: { rows: Voucher[] }) {
  const t = useTranslations("vouchers")
  const me = useAuthStore((state) => state.user?.id)
  return (
    <RowList>
      {rows.map((row) => (
        <ListRow
          key={row.id}
          href={`/vouchers/${row.id}`}
          title={row.name}
          subtitle={[
            row.store,
            row.uses_total !== null && row.uses_total > 1 && row.status !== "used"
              ? t("usesLeft", { count: row.uses_total - row.uses_count }) : null,
            row.owner_id !== me ? t("from", { username: row.owner_username }) : row.household_id ? null : t("onlyMe"),
          ].filter(Boolean).join(t("separator"))}
          value={row.status === "used"
            ? <span className="text-muted-foreground">{row.last_used_by ? t("usedBy", { username: row.last_used_by }) : t("used")}</span>
            : <ExpiryText voucher={row} className="text-xs sm:text-sm" />}
        />
      ))}
    </RowList>
  )
}

/** 票券：結帳時要找得到，所以能用的在前、快到期的排最前面；用過與過期的收起來。 */
export default function VouchersPage() {
  const t = useTranslations("vouchers")
  const query = useVouchers()
  const [showPast, setShowPast] = useState(false)
  const add = (
    <EditableOnly>
      <Button asChild>
        <Link href={"/vouchers/new" as never}>
          <Plus aria-hidden />
          {t("add")}
        </Link>
      </Button>
    </EditableOnly>
  )
  return (
    <PageFrame width="reading">
      <PageHeading title={t("title")}>{query.data?.length ? add : null}</PageHeading>
      <QueryBlock query={query} isEmpty={(rows) => rows.length === 0} empty={t("empty")} emptyAction={add}>
        {(rows) => {
          const active = rows.filter((row) => row.status === "active")
          const past = rows.filter((row) => row.status !== "active")
          return (
            <div className="space-y-6">
              {active.length ? <Rows rows={active} /> : <p className="text-sm text-muted-foreground">{t("noneActive")}</p>}
              {past.length ? (
                <section className="space-y-2">
                  <h2>
                    <button
                      type="button" aria-expanded={showPast} onClick={() => setShowPast((open) => !open)}
                      className="flex min-h-11 items-center gap-1 rounded-sm text-sm font-medium"
                    >
                      {t("past", { count: past.length })}
                      <ChevronDown aria-hidden className={cn("size-4", showPast && "rotate-180")} />
                    </button>
                  </h2>
                  {showPast ? <Rows rows={past} /> : null}
                </section>
              ) : null}
            </div>
          )
        }}
      </QueryBlock>
    </PageFrame>
  )
}
