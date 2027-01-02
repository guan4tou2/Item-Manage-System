"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Copy, Pencil, Trash2 } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"

import { AuthImage } from "@/components/common/auth-image"
import { PageHeading } from "@/components/common/page-frame"
import { showUndoToast } from "@/components/common/undo-toast"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { changeVoucherUses, deleteVoucher, usedByOther, type Voucher, type VoucherCode } from "@/lib/api/vouchers"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatDateTime } from "@/lib/format/date"
import { useGroups } from "@/lib/hooks/use-groups"
import { useScreenAwake } from "@/lib/hooks/use-screen-awake"

import { CodeImage } from "./code-image"
import { ExpiryText } from "./expiry-text"

/** 出示一張票券：條碼放最上面，店員掃完按「標示為已使用」，其他家人馬上知道不能再用。 */
export function VoucherDetail({ voucher }: { voucher: Voucher }) {
  const t = useTranslations("vouchers")
  const locale = useLocale()
  const router = useRouter()
  const queryClient = useQueryClient()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const me = useAuthStore((state) => state.user?.id)
  const groups = useGroups().data
  const [asking, setAsking] = useState(false)
  const [notice, setNotice] = useState<{ text: string; taken: boolean } | null>(null)
  const active = voucher.status === "active"
  useScreenAwake(active)

  const save = (next: Voucher) => {
    queryClient.setQueryData(["vouchers", next.id], next)
    void queryClient.invalidateQueries({ queryKey: ["vouchers"], exact: true })
    void queryClient.invalidateQueries({ queryKey: ["notifications"] })
  }
  const change = useMutation({
    mutationFn: ({ action, seen }: { action: "use" | "unuse"; seen: number }) =>
      changeVoucherUses(voucher.id, action, seen, token),
    onMutate: () => setNotice(null),
    onSuccess: (next, { action }) => {
      save(next)
      if (action === "unuse") toast.success(t("markedUnused"))
      else showUndoToast(t("markedUsed", { name: next.name }), {
        undoLabel: t("undo"), onUndo: () => change.mutate({ action: "unuse", seen: next.uses_count }),
      })
    },
    onError: (error) => {
      const other = usedByOther(error)
      const text = !other ? describe(error, t("useFailed"))
        : other.by && other.at ? t("alreadyUsed", { username: other.by, time: formatDateTime(other.at, locale) }) : t("changedElsewhere")
      setNotice({ text, taken: Boolean(other?.by) })
      void queryClient.invalidateQueries({ queryKey: ["vouchers"] })
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteVoucher(voucher.id, token),
    onSuccess: () => {
      router.replace("/vouchers" as never)
      queryClient.removeQueries({ queryKey: ["vouchers", voucher.id] })
      void queryClient.invalidateQueries({ queryKey: ["vouchers"], exact: true })
      toast.success(t("deleted", { name: voucher.name }))
    },
  })

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(t("copied"))
    } catch {
      toast.error(t("copyFailed"))
    }
  }

  const group = groups?.find((row) => row.id === voucher.household_id)?.name
  const left = voucher.uses_total === null ? null : voucher.uses_total - voucher.uses_count
  const codes = voucher.codes as VoucherCode[]
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <PageHeading title={voucher.name}>
          {voucher.can_edit ? (
            <Button asChild variant="outline">
              <Link href={`/vouchers/${voucher.id}/edit` as never}><Pencil aria-hidden />{t("edit")}</Link>
            </Button>
          ) : null}
        </PageHeading>
        <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
          {voucher.store ? <span className="[overflow-wrap:anywhere]">{voucher.store}</span> : null}
          <ExpiryText voucher={voucher} />
          {left !== null && (voucher.uses_total ?? 1) > 1 ? <span>{t("usesLeft", { count: left })}</span> : null}
        </p>
      </div>

      {voucher.status === "used" ? (
        <p role="status" className="rounded-md border bg-muted p-3 text-sm">
          {voucher.last_used_by && voucher.last_used_at
            ? t("alreadyUsed", { username: voucher.last_used_by, time: formatDateTime(voucher.last_used_at, locale) })
            : t("used")}
        </p>
      ) : null}
      {/* 畫面更新成「已使用」後，上面那一句已經說了是誰用的 */}
      {notice && !(notice.taken && voucher.status === "used") ? (
        <p role="alert" className="text-sm text-destructive">{notice.text}</p>
      ) : null}

      {codes.length ? (
        <ul className="space-y-4" aria-label={t("codesHeading")}>
          {codes.map((code) => (
            <li key={`${code.format}:${code.value}`} className="space-y-1">
              <CodeImage code={code} />
              <Button type="button" variant="ghost" size="sm" onClick={() => void copy(code.value)}>
                <Copy aria-hidden />{t("copy")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {voucher.can_edit && active && voucher.uses_total !== null ? (
        <Button
          type="button" className="w-full sm:w-auto" disabled={change.isPending}
          onClick={() => change.mutate({ action: "use", seen: voucher.uses_count })}
        >
          {(voucher.uses_total ?? 1) > 1 ? t("useOne") : t("markUsed")}
        </Button>
      ) : null}
      {voucher.can_edit && voucher.uses_total !== null && voucher.uses_count > 0 ? (
        <Button
          type="button" variant="outline" className="w-full sm:ml-2 sm:w-auto" disabled={change.isPending}
          onClick={() => change.mutate({ action: "unuse", seen: voucher.uses_count })}
        >
          {voucher.uses_total > 1 ? t("undoOne") : t("markUnused")}
        </Button>
      ) : null}

      {voucher.image_id ? (
        <section className="space-y-2" aria-labelledby="voucher-original">
          <h2 id="voucher-original" className="text-base font-semibold">{t("original")}</h2>
          <AuthImage
            imageId={voucher.image_id} alt={t("originalAlt", { name: voucher.name })}
            className="mx-auto h-auto max-w-full rounded-md border"
            placeholder={<p className="text-sm text-muted-foreground">{t("originalLoading")}</p>}
            fallback={<p role="alert" className="text-sm text-destructive">{t("originalFailed")}</p>}
          />
        </section>
      ) : null}

      {voucher.note ? (
        <section className="space-y-1">
          <h2 className="text-base font-semibold">{t("note")}</h2>
          <p className="max-w-measure text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{voucher.note}</p>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm text-muted-foreground">
        <p>
          {voucher.owner_id !== me ? t("from", { username: voucher.owner_username })
            : voucher.household_id === null ? t("onlyMe") : group ? t("sharedWith", { group }) : null}
        </p>
        {voucher.can_delete ? (
          <Button type="button" variant="ghost" className="text-destructive" onClick={() => setAsking(true)}>
            <Trash2 aria-hidden />{t("delete")}
          </Button>
        ) : null}
      </div>

      <AlertDialog open={asking} onOpenChange={(open) => { if (!remove.isPending) setAsking(open) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteTitle", { name: voucher.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t("deleteBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          {remove.isError ? <p role="alert" className="text-sm text-destructive">{describe(remove.error, t("deleteFailed"))}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive" disabled={remove.isPending}
              onClick={(event) => { event.preventDefault(); remove.mutate() }}
            >
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
