'use client'

import type { Route } from 'next'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'

import { BlockError } from '@/components/common/block-state'
import { Button } from '@/components/ui/button'
import { dismissWelcomeSummary, recordWelcomeVisit } from '@/lib/api/welcome'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDate } from '@/lib/format/date'

import { formatRelativeTime } from '@/lib/format/date'
import { rowLink, sectionLink } from './section'

// 到期、低庫存、借出與提醒已經是首頁本身的區塊，這裡只補首頁沒有的兩項。
const ELSEWHERE = {
  shopping_open: '/shopping',
  handoffs_open: '/home?tab=today',
} satisfies Record<string, Route>

/** 久未使用後回來時，列出這段期間家人做的變動；按下「標記已查看」後收起（DESIGN.md 家庭操作）。 */
export function DashboardReturnSummary() {
  const t = useTranslations('welcome')
  const locale = useLocale()
  const describe = useApiErrorMessage()
  const token = useAccessToken()
  const actor = useAuthStore((state) => state.user?.id)
  const qc = useQueryClient()
  const key = ['welcome-visit', actor]
  const visit = useQuery({
    queryKey: key,
    queryFn: () => recordWelcomeVisit(token),
    enabled: !!actor && !!token,
    staleTime: 60_000,
  })
  const dismiss = useMutation({
    mutationFn: (until: string) => dismissWelcomeSummary(until, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  })
  const summary = visit.data?.summary
  if (!summary) {
    return visit.data === undefined && visit.isError ? (
      <BlockError
        message={t('returnLoadError')}
        retrying={visit.isFetching}
        onRetry={() => void visit.refetch()}
      />
    ) : null
  }
  const elsewhere = (Object.keys(ELSEWHERE) as (keyof typeof ELSEWHERE)[]).filter(
    (kind) => summary.todos[kind] > 0,
  )
  return (
    <section className="space-y-2 rounded-lg border bg-card p-4" aria-labelledby="return-summary">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="return-summary" className="text-base font-semibold">
          {t('since', { date: formatDate(summary.since, locale, 'Asia/Taipei') })}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={dismiss.isPending}
          onClick={() => dismiss.mutate(summary.until)}
        >
          {t('acknowledge')}
        </Button>
      </div>
      {dismiss.isError && (
        <p role="alert" className="text-sm text-destructive">
          {describe(dismiss.error, t('dismissError'))}
        </p>
      )}
      {summary.activity.length ? (
        <ul className="divide-y lg:columns-2 lg:gap-x-10 lg:divide-y-0">
          {summary.activity.map((event, index) => {
            const body = (
              <>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-medium">{event.name}</span>
                  <span className="ml-2 text-muted-foreground">{t(`activity.${event.type}`)}</span>
                </span>
                <time dateTime={event.at} className="shrink-0 text-xs text-muted-foreground">
                  {formatRelativeTime(event.at, locale)}
                </time>
              </>
            )
            return (
              <li key={`${event.at}-${event.type}-${index}`} className="break-inside-avoid">
                {event.item_id ? (
                  <Link href={`/items/${event.item_id}`} className={rowLink}>
                    {body}
                  </Link>
                ) : (
                  <div className={rowLink}>{body}</div>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t('noChanges')}</p>
      )}
      {elsewhere.length > 0 && (
        <p className="flex flex-wrap gap-x-4 text-sm">
          {elsewhere.map((kind) => (
            <Link key={kind} href={ELSEWHERE[kind]} className={sectionLink}>
              <span className="tabular-nums">{t(`todo.${kind}`, { count: summary.todos[kind] })}</span>
            </Link>
          ))}
        </p>
      )}
    </section>
  )
}
