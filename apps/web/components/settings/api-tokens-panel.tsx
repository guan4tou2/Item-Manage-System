"use client"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { ConfirmAction } from "@/components/settings/confirm-action"
import { TextField } from "@/components/settings/form-field"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import * as api from "@/lib/api/api-tokens"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatDateTime } from "@/lib/format/date"

type ApiToken = Awaited<ReturnType<typeof api.listTokens>>[number]

/**
 * API 權杖：建立（權杖只顯示一次，可複製）、看上次使用時間、刪除。
 * 刪除無法復原，會讓使用它的程式立刻失效，所以先確認並寫出權杖名稱。
 */
export function ApiTokensPanel() {
  const t = useTranslations("settings.tokens")
  const fieldError = useTranslations("errors.field")
  const locale = useLocale()
  const token = useAccessToken()
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  const list = useQuery({
    queryKey: ["api-tokens"],
    queryFn: () => api.listTokens(token),
    enabled: token !== null,
    // AI 助理的連接在自己的頁面管理
    select: (rows) => rows.filter((row) => row.access === "full"),
  })
  const create = useMutation({
    mutationFn: (name: string) => api.createToken(name, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["api-tokens"] }),
  })
  const del = useMutation({
    mutationFn: (id: string) => api.deleteToken(id, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["api-tokens"] }),
  })
  const [name, setName] = useState("")
  const [nameError, setNameError] = useState<string | null>(null)
  const [newToken, setNewToken] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const onCreate = async () => {
    if (create.isPending) return
    if (!name.trim()) {
      setNameError(fieldError("missing"))
      document.getElementById("token-name")?.focus()
      return
    }
    try {
      const res = await create.mutateAsync(name.trim())
      setNewToken(res.token)
      setCopied(false)
      setName("")
    } catch (error) {
      toast.error(describe(error, t("createFailed")))
    }
  }

  const onCopy = async () => {
    if (!newToken) return
    try {
      await navigator.clipboard.writeText(newToken)
      setCopied(true)
      toast.success(t("copiedToast"))
    } catch {
      toast.error(t("copyFailed"))
    }
  }

  const onDelete = async (row: ApiToken) => {
    try {
      await del.mutateAsync(row.id)
      toast.success(t("deleted", { name: row.name }))
    } catch (error) {
      toast.error(describe(error, t("deleteFailed")))
    }
  }

  const lastUsed = (row: ApiToken) =>
    row.last_used_at ? formatDateTime(row.last_used_at, locale) : t("neverUsed")
  const deleteButton = (row: ApiToken) => (
    <ConfirmAction
      trigger={
        <Button size="sm" variant="ghost" aria-label={t("deleteToken", { name: row.name })} disabled={del.isPending}>
          {t("delete")}
        </Button>
      }
      title={t("deleteTitle", { name: row.name })}
      body={t("deleteBody")}
      confirmLabel={t("deleteConfirm")}
      cancelLabel={t("cancel")}
      onConfirm={() => void onDelete(row)}
    />
  )

  return (
    <>
      <SettingsSection id="token-create-title" title={t("createTitle")}>
        <form method="post"
          noValidate
          className="flex max-w-md flex-wrap items-start gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void onCreate()
          }}
        >
          <div className="min-w-0 flex-1">
            <TextField
              id="token-name"
              label={t("nameLabel")}
              hint={t("nameHint")}
              maxLength={100}
              value={name}
              error={nameError}
              onChange={(event) => {
                setName(event.target.value)
                setNameError(null)
              }}
            />
          </div>
          <Button type="submit" className="mt-[1.625rem]" disabled={create.isPending} aria-busy={create.isPending}>
            {t("create")}
          </Button>
        </form>

        {newToken ? (
          <div role="status" className="max-w-measure space-y-2 rounded-md border border-input p-3">
            <Label htmlFor="token-value">{t("created")}</Label>
            <Input
              id="token-value"
              readOnly
              value={newToken}
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void onCopy()}>
                {copied ? t("copiedToast") : t("copy")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setNewToken(null)}>
                {t("close")}
              </Button>
            </div>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection id="token-list-title" title={t("listTitle")}>
        <QueryBlock query={list} isEmpty={(rows) => rows.length === 0} empty={t("empty")}>
          {(rows) => (
            <>
              <table className="hidden w-full text-sm md:table">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.name")}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.created")}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.lastUsed")}</th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">{t("cols.actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b">
                      <th scope="row" className="py-2 pr-4 text-left font-medium [overflow-wrap:anywhere]">{row.name}</th>
                      <td className="py-2 pr-4 tabular-nums">{formatDateTime(row.created_at, locale)}</td>
                      <td className="py-2 pr-4 tabular-nums text-muted-foreground">{lastUsed(row)}</td>
                      <td className="py-1 text-right">{deleteButton(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul role="list" className="divide-y border-y md:hidden">
                {rows.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium [overflow-wrap:anywhere]">{row.name}</p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {t("createdAt", { date: formatDateTime(row.created_at, locale) })}
                      </p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {t("lastUsed", { date: lastUsed(row) })}
                      </p>
                    </div>
                    {deleteButton(row)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </QueryBlock>
      </SettingsSection>
    </>
  )
}
