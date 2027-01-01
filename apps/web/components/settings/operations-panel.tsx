'use client'

import type { components } from '@ims/api-types'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useFormatter, useLocale, useTranslations } from 'next-intl'

import { QueryBlock } from '@/components/common/block-state'
import { SettingsSection } from '@/components/settings/settings-page-shell'
import { Button } from '@/components/ui/button'
import { apiFetch } from '@/lib/api/client'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDateTime } from '@/lib/format/date'

type Overview = components['schemas']['OperationsOverview']
const names: Record<string, string> = {
  'expiry-scan': 'expiry',
  'notification-digest': 'digest',
  'report.weekly': 'weekly',
  'report.monthly': 'monthly',
  'line-group-digest': 'lineGroupDigest',
}
/** 只有設定了對應整合才會執行的排程；從沒跑過就不列出，避免在沒有 LINE 的站台出現 LINE。 */
const OPTIONAL_JOBS = new Set(['line-group-digest'])

/** 系統健康（管理員）：整站備份、儲存空間、排程、通知。時間一律以臺北時區顯示。 */
export function OperationsPanel() {
  const t = useTranslations('operations')
  const channelLabel = useTranslations('settings.notificationPreferences.channelLabels')
  const fmt = useFormatter()
  const locale = useLocale()
  const token = useAccessToken()
  const owner = useAuthStore((s) => s.user?.id)
  const query = useQuery<Overview>({
    queryKey: ['operations', owner],
    enabled: !!token && !!owner,
    queryFn: async () => (await apiFetch('/admin/operations', { accessToken: token })).json(),
  })
  const stamp = (s?: string | null) => (s ? formatDateTime(s, locale, 'Asia/Taipei') : t('none'))
  function size(n: number) {
    const power = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
    return (
      fmt.number(n / 1024 ** power, { maximumFractionDigits: 1 }) +
      ' ' +
      ['B', 'KiB', 'MiB', 'GiB', 'TiB'][power]
    )
  }
  const muted = 'text-muted-foreground'

  return (
    <QueryBlock query={query} loadingRows={6} errorMessage={t('error')}>
      {(data) => {
        const { backup, runs, free_bytes: free, total_bytes: total } = data
        const last = backup.verified
        return (
          <div className="space-y-6 text-sm [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" className={`tabular-nums ${muted}`}>
                {t('asOf', { time: stamp(data.checked_at) })}
              </p>
              <Button
                variant="outline"
                size="sm"
                aria-busy={query.isFetching}
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {t('refresh')}
              </Button>
            </div>

            <SettingsSection id="operations-jobs-title" title={t('jobs')}>
              <table className="w-full max-w-3xl text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">{t('cols.job')}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t('cols.status')}</th>
                    <th scope="col" className="py-2 font-medium">{t('cols.lastRun')}</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.filter((job) => job.status || !OPTIONAL_JOBS.has(job.name)).map((job) => {
                    const bad = job.status === 'failed' || (job.status && job.stale)
                    return (
                      <tr key={job.name} className="border-b align-top">
                        <th scope="row" className="py-2 pr-4 text-left font-medium">
                          {job.name in names ? t(names[job.name] ?? 'none') : job.name}
                        </th>
                        <td className={bad ? 'py-2 pr-4 font-medium text-destructive' : 'py-2 pr-4'}>
                          {job.status ? t(job.status) : t('none')}
                          {job.errors > 0 && <span className="block font-normal">{t('issues', { count: job.errors })}</span>}
                          {job.started_at && job.stale && (
                            <span className="block font-normal">{t('stale', { hours: job.hours })}</span>
                          )}
                        </td>
                        <td className={`py-2 tabular-nums ${muted}`}>{job.started_at ? stamp(job.started_at) : null}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </SettingsSection>

            <SettingsSection id="operations-backup-title" title={t('backup')} description={t('backupHint')}>
              {backup.unreadable && (
                <p role="alert" className="text-destructive">
                  {t('corrupt')}
                </p>
              )}
              {backup.failed_at && (
                <p className="font-medium text-destructive">{t('backupFailed', { time: stamp(backup.failed_at) })}</p>
              )}
              <p className="tabular-nums">{last ? t('created', { time: stamp(last.created_at) }) : t('none')}</p>
              {last && (
                <p className="tabular-nums">{t(last.restored ? 'restored' : 'verified', { time: stamp(last.at) })}</p>
              )}
            </SettingsSection>

            <SettingsSection id="operations-disk-title" title={t('disk')}>
              {total && free != null ? (
                <div className="max-w-md space-y-2">
                  <p className="tabular-nums">{t('free', { free: size(free), total: size(total) })}</p>
                  <progress
                    className="h-2 w-full accent-primary"
                    aria-label={t('used')}
                    max={total}
                    value={total - free}
                  />
                </div>
              ) : (
                <p>{t('diskUnknown')}</p>
              )}
              <p className={`tabular-nums ${muted}`}>{t('files', { count: data.files, size: size(data.media_bytes) })}</p>
            </SettingsSection>

            <SettingsSection id="operations-notices-title" title={t('notices')}>
              <p className="tabular-nums">{t('volume', { count: data.notices_24h })}</p>
              <p className="tabular-nums">{t('tested', { time: stamp(data.tested_at) })}</p>
              {Object.entries(data.tested_channels).map(([key, ok]) => (
                <p key={key} className={ok ? undefined : 'text-destructive'}>
                  {t('channelResult', {
                    channel: channelLabel.has(key as never) ? channelLabel(key as never) : key,
                    result: t(ok ? 'sent' : 'notSent'),
                  })}
                </p>
              ))}
              <Button variant="outline" size="sm" asChild>
                <Link href="/settings/reminders">{t('testLink')}</Link>
              </Button>
            </SettingsSection>
          </div>
        )
      }}
    </QueryBlock>
  )
}
