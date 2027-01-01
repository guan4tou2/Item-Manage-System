'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { BindingCodeDisplay } from '@/components/line/binding-code-display'
import { Button } from '@/components/ui/button'
import { createLineBindingCode, getLineBindingStatus, type LineBindingCode } from '@/lib/api/line-bot'
import { useAccessToken } from '@/lib/auth/use-auth'

/** 顯示綁定碼期間輪詢連結狀態的間隔（毫秒）。 */
const POLL_MS = 4000

/**
 * 個人 LINE 綁定：在這裡產生短效綁定碼，再到 LINE 與官方帳號的一對一聊天傳送。
 * webhook 收到後會把傳送者的 LINE 帳號連到目前登入的帳號（不需要自己查 user ID）。
 */
export function LineBindingCode() {
  const t = useTranslations('lineBot.personal')
  const token = useAccessToken()
  const queryClient = useQueryClient()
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
    onError: () => toast.error(t('generateFailed')),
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
      <p role="alert" className="text-sm">
        {t('loadFailed')}{' '}
        <button type="button" className="underline" onClick={() => void status.refetch()}>
          {t('retry')}
        </button>
      </p>
    )
  }

  const data = status.data
  if (!data.webhook_configured) {
    return <p className="text-muted-foreground text-sm">{t('unavailable')}</p>
  }

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">{t('title')}</h3>
        <p className="text-muted-foreground mt-1 text-sm">{t('intro')}</p>
        {data.bot_basic_id ? (
          <p className="mt-1 text-sm">
            {t('addFriend')}{' '}
            <a
              className="underline"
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
        disabled={generate.isPending}
      >
        {generate.isPending ? t('generating') : showCode ? t('regenerate') : t('generate')}
      </Button>
    </div>
  )
}
