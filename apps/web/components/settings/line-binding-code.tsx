'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { BindingCodeDisplay } from '@/components/line/binding-code-display'
import { BlockError } from '@/components/common/block-state'
import { Button } from '@/components/ui/button'
import { createLineBindingCode, getLineBindingStatus, type LineBindingCode } from '@/lib/api/line-bot'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'

/** 顯示綁定碼期間輪詢連結狀態的間隔（毫秒）。 */
const POLL_MS = 4000

/**
 * 個人 LINE 綁定：在這裡產生短效綁定碼，再到 LINE 與官方帳號的一對一聊天傳送。
 * webhook 收到後會把傳送者的 LINE 帳號連到目前登入的帳號（不需要自己查 user ID）。
 *
 * `manualEntry`：手動輸入 user ID 的表單。伺服器沒有 webhook 時它是唯一的方式，直接顯示；
 * 有 webhook 時收在「改用 user ID」底下，不佔版面。
 */
export function LineBindingCode({ manualEntry }: { manualEntry?: ReactNode }) {
  const t = useTranslations('lineBot.personal')
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const describe = useApiErrorMessage()
  // `wasVerified`：產生當下是否已驗證。已驗證的人重新綁定時，無法從狀態看出是否完成，
  // 因此只在「未驗證 → 已驗證」時自動收起綁定碼。
  const [issued, setIssued] = useState<(LineBindingCode & { wasVerified: boolean }) | null>(null)
  const [polling, setPolling] = useState(false)

  const status = useQuery({
    queryKey: ['channels', 'line-binding'],
    queryFn: () => getLineBindingStatus(token),
    enabled: token !== null,
    // 顯示綁定碼期間輪詢；LINE 端完成綁定後停止。
    refetchInterval: (query) =>
      polling && !(issued && !issued.wasVerified && query.state.data?.verified) ? POLL_MS : false,
  })
  const verified = status.data?.verified ?? false

  const generate = useMutation({
    mutationFn: () => createLineBindingCode(token),
    onSuccess: (data) => {
      setIssued({ ...data, wasVerified: verified })
      setPolling(true)
    },
    onError: (error) => toast.error(describe(error, t('generateFailed'))),
  })

  const completed = issued !== null && !issued.wasVerified && verified
  const showCode = issued !== null && !completed

  useEffect(() => {
    if (!completed) return
    toast.success(t('linkedToast'))
    void queryClient.invalidateQueries({ queryKey: ['channels', 'status'] })
  }, [completed, queryClient, t])

  // 綁定碼過期後收起，並停止輪詢。
  useEffect(() => {
    if (!issued) return
    const remaining = new Date(issued.expires_at).getTime() - Date.now()
    const timer = window.setTimeout(() => {
      setIssued(null)
      setPolling(false)
    }, Math.max(remaining, 0))
    return () => window.clearTimeout(timer)
  }, [issued])

  if (status.isLoading) return null
  if (status.isError || !status.data) {
    return (
      <>
        <BlockError
          message={t('loadFailed')}
          onRetry={() => void status.refetch()}
          retrying={status.isFetching}
        />
        {manualEntry}
      </>
    )
  }

  const data = status.data
  if (!data.webhook_configured) {
    return <>{manualEntry}</>
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="text-muted-foreground text-sm">{t('intro')}</p>
        {data.bot_basic_id ? (
          <p className="mt-1 text-sm">
            {t('addFriend')}{' '}
            <a
              className="text-primary underline underline-offset-4"
              href={`https://line.me/R/ti/p/${encodeURIComponent(data.bot_basic_id)}`}
              target="_blank"
              rel="noreferrer"
            >
              {data.bot_basic_id}
            </a>
          </p>
        ) : null}
      </div>

      {data.verified ? (
        <p className="text-sm">{t('verified')}</p>
      ) : data.linked ? (
        <p className="text-sm">{t('unverified')}</p>
      ) : null}

      {showCode && issued ? (
        <>
          <BindingCodeDisplay
            code={issued.code}
            expiresAt={issued.expires_at}
            message={issued.code}
            hint={t('send')}
          />
          <p className="text-muted-foreground text-sm" role="status">
            {t('waiting')}
          </p>
        </>
      ) : null}

      <Button
        type="button"
        variant={data.verified || showCode ? 'outline' : 'default'}
        size="sm"
        onClick={() => generate.mutate()}
        aria-busy={generate.isPending}
        disabled={generate.isPending}
      >
        {showCode ? t('regenerate') : t('generate')}
      </Button>
      {manualEntry ? (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground">
            {t('manualSummary')}
          </summary>
          <div className="pt-1">{manualEntry}</div>
        </details>
      ) : null}
    </div>
  )
}
