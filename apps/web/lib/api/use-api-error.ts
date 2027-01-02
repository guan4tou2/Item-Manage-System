'use client'

import { useTranslations } from 'next-intl'
import { useCallback } from 'react'

import { errorCodeKey, parseApiError, type ApiFieldIssue, type ParsedApiError } from './errors'

type Translator = ReturnType<typeof useTranslations<'errors'>>

function numeric(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 單一欄位問題 → 已翻譯的一句話（寫原因與修正方式，不顯示伺服器的英文訊息）。 */
export function describeIssue(t: Translator, issue: ApiFieldIssue): string {
  const { type, ctx, message } = issue
  const leaf = issue.field.split('.').pop() ?? ''
  if (type === 'missing') return t('field.missing')
  if (type === 'string_too_short' || type === 'too_short') {
    const min = numeric(ctx.min_length)
    return min === undefined ? t('field.invalid') : t('field.tooShort', { min })
  }
  if (type === 'string_too_long' || type === 'too_long') {
    const max = numeric(ctx.max_length)
    return max === undefined ? t('field.invalid') : t('field.tooLong', { max })
  }
  if (type === 'greater_than_equal') {
    const min = numeric(ctx.ge)
    return min === undefined ? t('field.invalid') : t('field.min', { min })
  }
  if (type === 'greater_than') {
    const min = numeric(ctx.gt)
    return min === undefined ? t('field.invalid') : t('field.moreThan', { min })
  }
  if (type === 'less_than_equal') {
    const max = numeric(ctx.le)
    return max === undefined ? t('field.invalid') : t('field.max', { max })
  }
  if (type === 'less_than') {
    const max = numeric(ctx.lt)
    return max === undefined ? t('field.invalid') : t('field.lessThan', { max })
  }
  if (type === 'int_parsing' || type === 'int_from_float') return t('field.integer')
  if (type.endsWith('_parsing') && /float|decimal|number/.test(type)) return t('field.number')
  if (/^(date|datetime|time)_/.test(type)) return t('field.date')
  if (type.startsWith('url_')) return t('field.url')
  if (type === 'enum' || type === 'literal_error') return t('field.choice')
  if (type === 'string_pattern_mismatch') return t('field.pattern')
  if (/email/i.test(leaf) || /valid email address/i.test(message)) {
    // email-validator 對 .local／.test／.lan 等保留網域的說明
    return /special-use|reserved/i.test(message) ? t('field.emailReservedDomain') : t('field.email')
  }
  return t('field.invalid')
}

/** 表單層級（不屬於特定欄位）的一句話。 */
export function describeApiError(t: Translator, parsed: ParsedApiError, fallback?: string): string {
  // 伺服器有說要等多久時，時間比代碼對應的句子有用
  if (parsed.kind === 'rateLimited' && parsed.retryAfterSeconds) {
    return parsed.retryAfterSeconds >= 90
      ? t('rateLimitedMinutes', { minutes: Math.ceil(parsed.retryAfterSeconds / 60) })
      : t('rateLimited', { seconds: parsed.retryAfterSeconds })
  }
  if (parsed.code) {
    const key = `code.${errorCodeKey(parsed.code)}`
    if (t.has(key as never)) return t(key as never)
  }
  switch (parsed.kind) {
    case 'rateLimited':
      return t('rateLimitedUnknown')
    case 'validation':
      // 有指定 fallback（頁面自己的說法）時優先，否則用通用句
      return fallback ?? t('validation')
    case 'unknown':
      return fallback ?? t('unknown')
    case 'server':
    case 'notFound':
    case 'conflict':
      return fallback ?? t(parsed.kind)
    default:
      return t(parsed.kind)
  }
}

/**
 * 任意錯誤 → 一句已翻譯的訊息。
 *
 * ```ts
 * const describe = useApiErrorMessage()
 * toast.error(describe(error, t('items.saveFailed')))
 * ```
 */
export function useApiErrorMessage(): (error: unknown, fallback?: string) => string {
  const t = useTranslations('errors')
  return useCallback(
    (error: unknown, fallback?: string) => describeApiError(t, parseApiError(error), fallback),
    [t],
  )
}

export interface ApiFormErrors {
  /** 欄位名稱 → 訊息（同欄位多筆時取第一筆）。 */
  fields: Record<string, string>
  /** 不屬於任何已知欄位的訊息；沒有欄位錯誤時一定至少有一筆。 */
  form: string[]
}

/**
 * 表單送出失敗時，把伺服器的驗證結果分到各欄位。
 *
 * ```ts
 * const toFormErrors = useApiFormErrors()
 * const { fields, form } = toFormErrors(error, { fields: ['email', 'username', 'password'] })
 * for (const [name, message] of Object.entries(fields)) setError(name, { message })
 * setFormError(form[0] ?? null)
 * ```
 *
 * - `fields`：這張表單有的欄位。伺服器回報其他欄位時，訊息歸到 `form`。省略則全部視為已知。
 * - `aliases`：伺服器欄位名 → 表單欄位名，例如 `{ invite_token: 'invite' }`。
 * - `codes`：`detail` 字串 → 欄位名，例如 `{ 'email already registered': 'email' }`，
 *   讓「已被使用」這類 409 也顯示在欄位下方。
 */
export function useApiFormErrors(): (
  error: unknown,
  options?: {
    fields?: readonly string[]
    aliases?: Record<string, string>
    codes?: Record<string, string>
    fallback?: string
  },
) => ApiFormErrors {
  const t = useTranslations('errors')
  return useCallback(
    (error, options = {}) => {
      const parsed = parseApiError(error)
      const result: ApiFormErrors = { fields: {}, form: [] }
      const known = options.fields ? new Set(options.fields) : null
      for (const issue of parsed.issues) {
        const root = issue.field.split('.')[0] ?? ''
        const name = options.aliases?.[issue.field] ?? options.aliases?.[root] ?? issue.field
        const message = describeIssue(t, issue)
        if (name && (known === null || known.has(name))) {
          result.fields[name] ??= message
        } else if (!result.form.includes(message)) {
          result.form.push(message)
        }
      }
      const codeField = parsed.code ? options.codes?.[parsed.code] : undefined
      if (codeField) {
        result.fields[codeField] ??= describeApiError(t, parsed, options.fallback)
      } else if (parsed.issues.length === 0) {
        result.form.push(describeApiError(t, parsed, options.fallback))
      }
      return result
    },
    [t],
  )
}
