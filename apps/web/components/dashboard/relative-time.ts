import { formatRelativeDay } from '@/lib/format/date'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * 首頁活動與通知用的相對時間：一小時內寫分鐘、今天之內寫小時，其餘交給
 * `formatRelativeDay`（七天內「昨天」「3 天前」，更久寫日期）。不顯示秒。
 */
export function formatRelativeTime(iso: string, locale: string, now: Date = new Date()): string {
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return '—'
  const elapsed = now.getTime() - then.getTime()
  if (elapsed < 0 || elapsed >= 24 * HOUR || then.getDate() !== now.getDate()) {
    return formatRelativeDay(then, locale, now)
  }
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (elapsed < MINUTE) return relative.format(0, 'second')
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute')
  return relative.format(-Math.floor(elapsed / HOUR), 'hour')
}

/** `YYYY-MM-DD` 距離臺北今日的天數；過期為負值。 */
export function daysFromToday(day: string, now: Date = new Date()): number {
  const today = new Date(now.getTime() + 8 * HOUR).toISOString().slice(0, 10)
  return Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / (24 * HOUR))
}
