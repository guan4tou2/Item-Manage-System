'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useFormatter, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { BindingCodeDisplay } from '@/components/line/binding-code-display'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  createLineGroupBindingCode,
  getLineGroupStatus,
  unbindLineGroup,
  updateLineGroupSettings,
  type LineBindingCode,
  type LineGroupStatus,
  type LinePushMode,
} from '@/lib/api/line-bot'
import { useAccessToken } from '@/lib/auth/use-auth'

const POLL_MS = 4000
const PUSH_MODES: LinePushMode[] = ['daily', 'weekly', 'off']

function PushSettings({ groupId, status }: { groupId: string; status: LineGroupStatus }) {
  const t = useTranslations('lineBot.group')
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<LinePushMode>(status.push_mode ?? 'daily')
  const [time, setTime] = useState(status.digest_time ?? '09:00')

  const save = useMutation({
    mutationFn: () => updateLineGroupSettings(groupId, { push_mode: mode, digest_time: time }, token),
    onSuccess: (data) => {
      queryClient.setQueryData(['groups', 'line', groupId], data)
      toast.success(t('saved'))
    },
    onError: () => toast.error(t('saveFailed')),
  })
  const dirty = mode !== status.push_mode || time !== status.digest_time

  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="line-push-mode">{t('pushMode')}</Label>
        <Select value={mode} onValueChange={(value: LinePushMode) => setMode(value)}>
          <SelectTrigger id="line-push-mode" className="min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PUSH_MODES.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`mode.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="line-digest-time">{t('digestTime')}</Label>
        <Input
          id="line-digest-time"
          type="time"
          className="min-h-11"
          value={time}
          disabled={mode === 'off'}
          onChange={(event) => setTime(event.target.value)}
          required
        />
      </div>
      <Button type="submit" className="min-h-11" disabled={!dirty || save.isPending || !time}>
        {save.isPending ? t('saving') : t('save')}
      </Button>
    </form>
  )
}

/**
 * 家庭群組頁的 LINE 群組綁定：狀態人人可見；產生綁定碼、推播設定與解除綁定
 * 只開放擁有者與管理員（後端另行驗證）。
 */
export function LineGroupBinding({ groupId }: { groupId: string }) {
  const t = useTranslations('lineBot.group')
  const format = useFormatter()
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const [issued, setIssued] = useState<LineBindingCode | null>(null)
  const queryKey = ['groups', 'line', groupId]

  const status = useQuery({
    queryKey,
    queryFn: () => getLineGroupStatus(groupId, token),
    enabled: token !== null,
    // 顯示綁定碼期間輪詢；LINE 端完成綁定後停止。
    refetchInterval: (query) => (issued && !query.state.data?.bound ? POLL_MS : false),
  })

  const generate = useMutation({
    mutationFn: () => createLineGroupBindingCode(groupId, token),
    onSuccess: (data) => setIssued(data),
    onError: () => toast.error(t('generateFailed')),
  })

  const unbind = useMutation({
    mutationFn: () => unbindLineGroup(groupId, token),
    onSuccess: () => {
      setIssued(null)
      toast.success(t('unbound'))
      void queryClient.invalidateQueries({ queryKey })
    },
    onError: () => toast.error(t('unbindFailed')),
  })

  // 綁定碼過期後收起。
  useEffect(() => {
    if (!issued) return
    const remaining = new Date(issued.expires_at).getTime() - Date.now()
    const timer = window.setTimeout(() => setIssued(null), Math.max(remaining, 0))
    return () => window.clearTimeout(timer)
  }, [issued])

  const data = status.data
  const ready = Boolean(data?.configured && data.webhook_configured)

  return (
    <section className="space-y-3 rounded-md border p-4" aria-labelledby="line-group-heading">
      <h2 id="line-group-heading" className="text-lg font-semibold">
        {t('title')}
      </h2>

      {status.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : !data ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm">
            {t('loadFailed')}
          </p>
          <Button variant="outline" size="sm" onClick={() => void status.refetch()}>
            {t('retry')}
          </Button>
        </div>
      ) : !ready ? (
        <p className="text-muted-foreground text-sm">{t('unavailable')}</p>
      ) : data.bound ? (
        <>
          <p className="text-sm">
            {data.line_group_name
              ? t('boundTo', { name: data.line_group_name })
              : t('boundUnnamed')}
            {data.bound_at
              ? ` ${t('boundAt', { date: format.dateTime(new Date(data.bound_at), { dateStyle: 'medium' }) })}`
              : ''}
          </p>
          <p className="text-muted-foreground text-sm">{t('privacy')}</p>
          <p className="text-muted-foreground text-sm">
            {data.last_push_status ? t(`lastStatus.${data.last_push_status}`) : t('lastStatus.none')}
            {data.last_pushed_at
              ? ` ${t('lastPushedAt', {
                  date: format.dateTime(new Date(data.last_pushed_at), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                })}`
              : ''}
          </p>
          {data.can_manage ? (
            <>
              {/* key：儲存後以伺服器值重設表單 */}
              <PushSettings
                key={`${data.push_mode}-${data.digest_time}`}
                groupId={groupId}
                status={data}
              />
              <p className="text-muted-foreground text-xs">{t('quotaHint')}</p>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={unbind.isPending}>
                    {t('unbind')}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('unbind')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('unbindHint')}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction
                      className={buttonVariants({ variant: 'destructive' })}
                      onClick={() => unbind.mutate()}
                    >
                      {t('unbind')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : (
            <p className="text-sm">
              {t('pushSummary', {
                mode: t(`mode.${data.push_mode ?? 'off'}`),
                time: data.digest_time ?? '',
              })}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">{t('intro')}</p>
          {data.can_manage ? (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>
                  {t('stepInvite')}
                  {data.bot_basic_id ? ` (${data.bot_basic_id})` : ''}
                </li>
                <li>{t('stepGenerate')}</li>
                <li>{t('stepSend')}</li>
              </ol>
              <p className="text-muted-foreground text-sm">{t('privacy')}</p>
              {issued ? (
                <>
                  <BindingCodeDisplay
                    code={issued.code}
                    expiresAt={issued.expires_at}
                    message={`/綁定 ${issued.code}`}
                    hint={t('send', { message: `/綁定 ${issued.code}` })}
                  />
                  <p className="text-muted-foreground text-sm" role="status">
                    {t('waiting')}
                  </p>
                </>
              ) : null}
              <Button
                variant={issued ? 'outline' : 'default'}
                onClick={() => generate.mutate()}
                disabled={generate.isPending}
              >
                {generate.isPending ? t('generating') : issued ? t('regenerate') : t('generate')}
              </Button>
            </>
          ) : (
            <p className="text-sm">{t('askManager')}</p>
          )}
        </>
      )}
    </section>
  )
}
