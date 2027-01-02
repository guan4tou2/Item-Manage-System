import { ApiError, NetworkError, TimeoutError } from './client'

/**
 * 把 API 失敗整理成畫面可用的形狀（DESIGN.md §7.2 表單細則、§7.4）。
 *
 * - FastAPI 422 的 `detail[]` → 逐欄位的 `issues`，頁面把訊息放到對應欄位下方。
 * - `HTTPException(detail="…")` → `code`，由 `use-api-error.ts` 對到訊息目錄的 `errors.code.*`。
 * - 其餘依狀態碼歸類到 `kind`，給一般性的說明。
 *
 * 這個檔案不含文案；翻譯在 `lib/api/use-api-error.ts`。
 */
export type ApiErrorKind =
  | 'offline'
  | 'timeout'
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'notFound'
  | 'conflict'
  | 'validation'
  | 'tooLarge'
  | 'rateLimited'
  | 'server'
  | 'unknown'

export interface ApiFieldIssue {
  /** 欄位名稱：`loc` 去掉 `body`／`query`／`path` 後以 `.` 連接，例如 `email`、`items.0.quantity`。 */
  field: string
  /** Pydantic 的錯誤類型，例如 `missing`、`string_too_short`、`value_error`。 */
  type: string
  /** 伺服器的原始英文訊息；只作為除錯與比對用，不直接顯示。 */
  message: string
  ctx: Record<string, unknown>
}

export interface ParsedApiError {
  kind: ApiErrorKind
  status?: number
  /** `detail` 是字串時的原值，例如 `invite_invalid`、`email already registered`。 */
  code?: string
  issues: ApiFieldIssue[]
  retryAfterSeconds?: number
}

const LOCATION_PREFIXES = new Set(['body', 'query', 'path', 'header', 'cookie'])

function kindForStatus(status: number): ApiErrorKind {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'notFound'
  if (status === 409) return 'conflict'
  if (status === 413) return 'tooLarge'
  if (status === 422 || status === 400) return 'validation'
  if (status === 429) return 'rateLimited'
  if (status >= 500) return 'server'
  return 'unknown'
}

function toIssue(raw: unknown): ApiFieldIssue | null {
  if (raw === null || typeof raw !== 'object') return null
  const entry = raw as { loc?: unknown; type?: unknown; msg?: unknown; ctx?: unknown }
  const loc = Array.isArray(entry.loc) ? entry.loc.map(String) : []
  const path = loc.length > 1 && LOCATION_PREFIXES.has(loc[0] ?? '') ? loc.slice(1) : loc
  return {
    field: path.join('.'),
    type: typeof entry.type === 'string' ? entry.type : 'invalid',
    message: typeof entry.msg === 'string' ? entry.msg : '',
    ctx: entry.ctx !== null && typeof entry.ctx === 'object' ? (entry.ctx as Record<string, unknown>) : {},
  }
}

export function parseApiError(error: unknown): ParsedApiError {
  if (error instanceof TimeoutError) return { kind: 'timeout', issues: [] }
  if (error instanceof NetworkError) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    return { kind: offline ? 'offline' : 'network', issues: [] }
  }
  if (!(error instanceof ApiError)) return { kind: 'unknown', issues: [] }

  const detail = (error.body as { detail?: unknown } | null)?.detail
  const issues = Array.isArray(detail)
    ? detail.flatMap((raw) => {
        const issue = toIssue(raw)
        return issue ? [issue] : []
      })
    : []
  return {
    kind: kindForStatus(error.status),
    status: error.status,
    code: detailCode(detail),
    issues,
    retryAfterSeconds: error.retryAfterSeconds,
  }
}

/** 訊息目錄的鍵不能含空白與標點：`email already registered` → `email_already_registered`。 */
/** `detail` 是字串，或是帶 `code` 的物件（位置 API：`{ code: 'has_items' }`）。 */
function detailCode(detail: unknown): string | undefined {
  if (typeof detail === 'string') return detail
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const code = (detail as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

export function errorCodeKey(code: string): string {
  return code
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/** 這個錯誤重試也不會變（4xx）；react-query 的 `retry` 與「重試」按鈕據此判斷。 */
export function isDeterministicFailure(error: unknown): boolean {
  return error instanceof ApiError && error.status < 500
}

/** 計入「連不上伺服器」橫幅的失敗：網路、逾時、5xx。 */
export function isConnectivityFailure(error: unknown): boolean {
  return error instanceof NetworkError || (error instanceof ApiError && error.status >= 500)
}
