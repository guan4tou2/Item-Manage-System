/**
 * 日期與時間的共用格式（稽核 S-16）。全站一種寫法，不顯示秒。
 *
 * - `formatDate`：日期。zh-TW「2027/1/31」、en「Jan 31, 2027」。
 * - `formatDateTime`：日期加時分。zh-TW「2027/1/31 下午11:11」。
 * - `formatDateRange`：同一種日期格式的起訖，以「–」連接。
 * - `formatRelativeDay`：7 天內用「今天／昨天／3 天前／2 天後」，其餘退回 `formatDate`。
 *
 * 輸入可為 ISO 字串、`Date` 或時間戳；無效值回傳 `—`。純日期字串（`YYYY-MM-DD`）視為當地日期，
 * 不經 UTC 換算，避免在臺北時區以外的裝置差一天。`timeZone` 只在需要固定時區（報表、排程）時傳入。
 */
const EM_DASH = '—'
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

type DateInput = string | number | Date | null | undefined

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'string') {
    const match = DATE_ONLY.exec(value)
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function dateOptions(locale: string): Intl.DateTimeFormatOptions {
  return locale.startsWith('zh')
    ? { year: 'numeric', month: 'numeric', day: 'numeric' }
    : { year: 'numeric', month: 'short', day: 'numeric' }
}

export function formatDate(value: DateInput, locale: string, timeZone?: string): string {
  const date = toDate(value)
  if (!date) return EM_DASH
  return new Intl.DateTimeFormat(locale, { ...dateOptions(locale), timeZone }).format(date)
}

/** 不同 ICU 版本在日期與時間之間用的空白不同（一般空白、細空白、窄不換行空白），統一成一般空白。 */
function plainSpaces(text: string): string {
  return text.replace(/[\u00a0\u2009\u202f]/g, ' ')
}

export function formatDateTime(value: DateInput, locale: string, timeZone?: string): string {
  const date = toDate(value)
  if (!date) return EM_DASH
  return plainSpaces(new Intl.DateTimeFormat(locale, {
    ...dateOptions(locale),
    // 24 小時制：「下午／晚上」這類時段用字隨瀏覽器與伺服器的 ICU 版本不同，會造成 hydration 不一致
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(date))
}

export function formatDateRange(start: DateInput, end: DateInput, locale: string): string {
  const from = formatDate(start, locale)
  const to = formatDate(end, locale)
  if (from === EM_DASH) return to
  if (to === EM_DASH || to === from) return from
  return `${from}–${to}`
}

const DAY_MS = 86_400_000

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

export function formatRelativeDay(value: DateInput, locale: string, now: Date = new Date()): string {
  const date = toDate(value)
  if (!date) return EM_DASH
  const days = Math.round((startOfDay(date) - startOfDay(now)) / DAY_MS)
  if (Math.abs(days) > 7) return formatDate(date, locale)
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day')
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * 活動、通知這類時間軸用的相對時間：一小時內寫分鐘、今天之內寫小時，其餘交給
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
