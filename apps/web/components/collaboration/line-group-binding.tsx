'use client'

import { useEffect, useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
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
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  createLineGroupBindingCode,
  getLineGroupStatus,
  unbindLineGroup,
  updateLineGroupSettings,
  type LineBindingCode,
  type LineGroupStatus,
  type LinePushMode,
} from '@/lib/api/line-bot'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDate, formatDateTime } from '@/lib/format/date'

const POLL_MS = 4000
const PUSH_MODES: LinePushMode[] = ['daily', 'weekly', 'off']

function PushSettings({ groupId, status }: { groupId: string; status: LineGroupStatus }) {
  const t = useTranslations('lineBot.group')
  const describe = useApiErrorMessage()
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
    onError: (error) => toast.error(describe(error, t('saveFailed'))),
  })
  const dirty = mode !== status.push_mode || time !== status.digest_time

  return (
    <form method="post"
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      <div className="grid gap-1.5">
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
      <div className="grid gap-1.5">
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
      <Button type="submit" variant="outline" disabled={!dirty || save.isPending || !time}>
        {t('save')}
      </Button>
    </form>
  )
}

/**
 * 家庭群組頁的 LINE 群組區塊。LINE 是選用的：
 * - 伺服器沒有設定 LINE（或讀不到狀態）時整個區塊不出現。
 * - 尚未綁定時只有擁有者與管理員看得到，而且預設收合成一行；一般成員看不到任何邀請綁定的文字。
 * - 已綁定時人人可見狀態，推播設定與解除綁定只開放擁有者與管理員（後端另行驗證）。
 */
export function LineGroupBinding({ groupId }: { groupId: string }) {
  const t = useTranslations('lineBot.group')
  const locale = useLocale()
  const describe = useApiErrorMessage()
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const headingId = useId()
  const [issued, setIssued] = useState<LineBindingCode | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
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
    onError: (error) => toast.error(describe(error, t('generateFailed'))),
  })

  const unbind = useMutation({
    mutationFn: () => unbindLineGroup(groupId, token),
    onSuccess: () => {
      setIssued(null)
      setSetupOpen(false)
      toast.success(t('unbound'))
      void queryClient.invalidateQueries({ queryKey })
    },
    onError: (error) => toast.error(describe(error, t('unbindFailed'))),
  })

  // 綁定碼過期後收起。
  useEffect(() => {
    if (!issued) return
    const remaining = new Date(issued.expires_at).getTime() - Date.now()
    const timer = window.setTimeout(() => setIssued(null), Math.max(remaining, 0))
    return () => window.clearTimeout(timer)
  }, [issued])

  const data = status.data
  if (!data || !data.configured || !data.webhook_configured) return null
  if (!data.bound && !data.can_manage) return null

  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-base font-semibold">
        {t('title')}
      </h2>

      {data.bound ? (
        <>
          <p className="text-sm">
            {data.line_group_name ? t('boundTo', { name: data.line_group_name }) : t('boundUnnamed')}
            {data.bound_at ? t('boundAt', { date: formatDate(data.bound_at, locale) }) : ''}
          </p>
          <p className="max-w-measure text-sm text-muted-foreground">{t('privacy')}</p>
          <p className="text-sm text-muted-foreground">
            {data.last_push_status ? t(`lastStatus.${data.last_push_status}`) : t('lastStatus.none')}
            {data.last_pushed_at
              ? t('lastPushedAt', { date: formatDateTime(data.last_pushed_at, locale) })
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
              <p className="max-w-measure text-xs text-muted-foreground">{t('quotaHint')}</p>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={unbind.isPending}>
                    {t('unbind')}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {data.line_group_name
                        ? t('unbindTitle', { name: data.line_group_name })
                        : t('unbindTitleUnnamed')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>{t('unbindHint')}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={() => unbind.mutate()}>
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
          <p className="max-w-measure text-sm text-muted-foreground">{t('intro')}</p>
          {setupOpen ? (
            <div className="space-y-3">
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>
                  {t('stepInvite')}
                  {data.bot_basic_id ? `（${data.bot_basic_id}）` : ''}
                </li>
                <li>{t('stepGenerate')}</li>
                <li>{t('stepSend')}</li>
              </ol>
              <p className="max-w-measure text-sm text-muted-foreground">{t('privacy')}</p>
              {issued ? (
                <>
                  <BindingCodeDisplay
                    code={issued.code}
                    expiresAt={issued.expires_at}
                    message={`/綁定 ${issued.code}`}
                    hint={t('send', { message: `/綁定 ${issued.code}` })}
                  />
                  <p className="text-sm text-muted-foreground" role="status">
                    {t('waiting')}
                  </p>
                </>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => generate.mutate()}
                  disabled={generate.isPending}
                >
                  {issued ? t('regenerate') : t('generate')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSetupOpen(false)
                    setIssued(null)
                  }}
                >
                  {t('closeSetup')}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              aria-expanded={false}
              onClick={() => setSetupOpen(true)}
            >
              {t('openSetup')}
            </Button>
          )}
        </>
      )}
    </section>
  )
}
