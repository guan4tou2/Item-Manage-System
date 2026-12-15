'use client'

import type { components } from '@ims/api-types'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { apiFetch } from '@/lib/api/client'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'

type Overview = components['schemas']['OperationsOverview']
const names: Record<string, string> = {
  'expiry-scan': 'expiry',
  'notification-digest': 'digest',
  'report.weekly': 'weekly',
  'report.monthly': 'monthly',
}
const channels: Record<string, string> = {
  email: 'Email',
  line: 'LINE',
  telegram: 'Telegram',
  web_push: 'Web Push',
}

export function OperationsPanel() {
  const t = useTranslations('operations')
  const fmt = useFormatter()
  const token = useAccessToken()
  const owner = useAuthStore((s) => s.user?.id)
  const { data, isFetching, isError, refetch } = useQuery<Overview>({
    queryKey: ['operations', owner],
    enabled: !!token && !!owner,
    queryFn: async () => (await apiFetch('/admin/operations', { accessToken: token })).json(),
  })
  const stamp = (s?: string | null) =>
    s
      ? fmt.dateTime(new Date(s), {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'Asia/Taipei',
        })
      : t('none')
  function size(n: number) {
    const power = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
    return (
      fmt.number(n / 1024 ** power, { maximumFractionDigits: 1 }) +
      ' ' +
      ['B', 'KiB', 'MiB', 'GiB', 'TiB'][power]
    )
  }
  const retry = (
    <Button
      variant="outline"
      className="min-h-11"
      onClick={() => void refetch()}
      disabled={isFetching}
    >
      {t('refresh')}
    </Button>
  )
  if (isError)
    return (
      <div className="space-y-3">
        <p role="alert">{t('error')}</p>
        {retry}
      </div>
    )
  if (!data)
    return (
      <p role="status" aria-busy="true">
        {t('loading')}
      </p>
    )
  const { backup, runs, free_bytes: free, total_bytes: total } = data
  const last = backup.verified
  const card = 'min-w-0 space-y-2 rounded-lg border bg-card p-4'
  const muted = 'text-muted-foreground'
  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className={muted}>
          {t('asOf', { time: stamp(data.checked_at) })}
        </p>
        {retry}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <h2 className="text-base font-semibold">{t('backup')}</h2>
          {backup.unreadable && <p role="alert">{t('corrupt')}</p>}
          {backup.failed_at && (
            <p className="font-medium text-destructive">
              {t('backupFailed', { time: stamp(backup.failed_at) })}
            </p>
          )}
          <p>{last ? t('created', { time: stamp(last.created_at) }) : t('none')}</p>
          {last && <p>{t(last.restored ? 'restored' : 'verified', { time: stamp(last.at) })}</p>}
          <p className={muted}>{t('backupHint')}</p>
        </section>
        <section className={card}>
          <h2 className="text-base font-semibold">{t('disk')}</h2>
          {total && free != null ? (
            <>
              <p>{t('free', { free: size(free), total: size(total) })}</p>
              <progress
                className="h-2 w-full accent-primary"
                aria-label={t('used')}
                max={total}
                value={total - free}
              />
            </>
          ) : (
            <p>{t('diskUnknown')}</p>
          )}
          <p className={muted}>{t('files', { count: data.files, size: size(data.media_bytes) })}</p>
        </section>
        <section className={card}>
          <h2 className="text-base font-semibold">{t('jobs')}</h2>
          <ul className="divide-y">
            {runs.map((job) => (
              <li className="py-2" key={job.name}>
                <div className="flex flex-wrap justify-between gap-1">
                  <span>{job.name in names ? t(names[job.name] ?? 'none') : job.name}</span>
                  <strong
                    className={
                      job.status === 'failed' || (job.status && job.stale)
                        ? 'text-destructive'
                        : 'font-medium'
                    }
                  >
                    {job.status ? t(job.status) : t('none')}
                  </strong>
                </div>
                {job.started_at && <p className={muted}>{stamp(job.started_at)}</p>}
                {job.errors > 0 && <p>{t('issues', { count: job.errors })}</p>}
                {job.started_at && job.stale && <p>{t('stale', { hours: job.hours })}</p>}
              </li>
            ))}
          </ul>
        </section>
        <section className={card}>
          <h2 className="text-base font-semibold">{t('notices')}</h2>
          <p>{t('volume', { count: data.notices_24h })}</p>
          <p>{t('tested', { time: stamp(data.tested_at) })}</p>
          {Object.entries(data.tested_channels).map(([key, ok]) => (
            <p key={key}>
              {channels[key] ?? key} · {t(ok ? 'sent' : 'failed')}
            </p>
          ))}
          <p className={muted}>{t('noticeHint')}</p>
          <Button variant="outline" className="min-h-11" asChild>
            <Link href="/settings/reminders">{t('testLink')}</Link>
          </Button>
        </section>
      </div>
    </div>
  )
}
