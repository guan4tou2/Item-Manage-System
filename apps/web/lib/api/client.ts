import type { paths } from '@ims/api-types'
import { useAuthStore } from '@/lib/auth/auth-store'

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? '/api'

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
    /** 伺服器的 `Retry-After`（秒）；429 節流時用來告訴使用者要等多久。 */
    public retryAfterSeconds?: number,
  ) {
    super(`api error ${status}`)
  }
}

export class NetworkError extends Error {
  constructor(public cause: unknown) { super("network request failed") }
}

/** 伺服器在期限內沒有回應（只套用在讀取請求，見 `DEFAULT_READ_TIMEOUT_MS`）。 */
export class TimeoutError extends NetworkError {
  constructor(public timeoutMs: number) {
    super(new Error(`no response within ${timeoutMs}ms`))
    this.message = "request timed out"
  }
}

/**
 * 讀取請求（GET）等待回應標頭的上限。伺服器停擺時，瀏覽器預設會等上數十秒，
 * 畫面只能一直顯示「載入中」；到期就丟 `TimeoutError`，讓區塊改顯示錯誤與重試。
 * 只計到收到回應標頭為止，不限制下載本體的時間。
 */
export const DEFAULT_READ_TIMEOUT_MS = 12_000

/** 伺服器端要花時間產生內容的讀取（匯出、標籤、備份、AI）：不套用預設期限。 */
const SLOW_READ = /\/(exports?|backups?|labels?|ai)(\/|\.|\?|$)|\.(pdf|csv|zip)(\?|$)/

type RequestInitWithToken = RequestInit & {
  accessToken?: string | null
  /** 等待回應標頭的毫秒數；`0` 表示不設期限。GET 預設 `DEFAULT_READ_TIMEOUT_MS`，其他方法預設不設。 */
  timeoutMs?: number
}

// 進行中的 refresh（single-flight）：多個請求同時 401 時共用，避免後端 cookie 被重複輪替
let refreshInFlight: Promise<string | null> | null = null

/** 以 httpOnly refresh cookie 換新 access token；成功寫回 store 並回傳新 token，失敗回 null。 */
function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
        if (!res.ok) return null
        const data = (await res.json().catch(() => null)) as { access_token?: unknown } | null
        if (typeof data?.access_token !== 'string' || !data.access_token) return null
        useAuthStore.getState().setAccessToken(data.access_token)
        return data.access_token
      } catch {
        return null
      } finally {
        refreshInFlight = null
      }
    })()
  }
  return refreshInFlight
}

async function sendRequest(path: string, init: RequestInitWithToken, token: string | null | undefined): Promise<Response> {
  const { accessToken: _ignored, timeoutMs: requestedTimeout, ...rest } = init
  const headers = new Headers(init.headers)
  // Only set JSON content-type when body is not FormData (browser sets boundary for FormData)
  if (!(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  if (token) {
    headers.set('authorization', `Bearer ${token}`)
  }
  const method = (init.method ?? 'GET').toUpperCase()
  const timeoutMs =
    requestedTimeout ?? (method === 'GET' && !SLOW_READ.test(path) ? DEFAULT_READ_TIMEOUT_MS : 0)
  const controller = timeoutMs > 0 ? new AbortController() : null
  let timedOut = false
  const timer = controller
    ? setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMs)
    : undefined
  // 呼叫端自己的 signal（例如離開頁面時取消）要繼續有效
  const forwardAbort = () => controller?.abort()
  if (controller && init.signal) {
    if (init.signal.aborted) controller.abort()
    else init.signal.addEventListener('abort', forwardAbort, { once: true })
  }
  try {
    return await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers,
      credentials: 'include',
      signal: controller ? controller.signal : init.signal,
    })
  } catch (error) {
    if (timedOut) throw new TimeoutError(timeoutMs)
    // 呼叫端主動取消不是網路錯誤，照原樣丟出讓 react-query 等呼叫端辨識
    if (init.signal?.aborted) throw error
    throw new NetworkError(error)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    init.signal?.removeEventListener('abort', forwardAbort)
  }
}

export async function apiFetch(path: string, init: RequestInitWithToken = {}): Promise<Response> {
  let response = await sendRequest(path, init, init.accessToken)
  if (response.status === 401 && init.accessToken && !path.startsWith('/auth/')) {
    // access token 過期：若 store 的 token 已被別的請求更新就直接沿用，否則 single-flight refresh
    const current = useAuthStore.getState().accessToken
    // store 已被清空（例如使用者剛登出）時不嘗試 refresh，避免復活已結束的 session
    const newToken = current === null ? null : current !== init.accessToken ? current : await refreshAccessToken()
    if (newToken) {
      // 只重試一次；重試後仍 401 則落入下方清 store 流程，不再循環
      response = await sendRequest(path, init, newToken)
    }
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (response.status === 401) {
      // Token is actually invalid → clear store (cookie-sync subscriber will clear the cookie)
      useAuthStore.getState().clear()
    }
    const retryAfter = Number(response.headers.get('retry-after'))
    throw new ApiError(
      response.status,
      body,
      Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : undefined,
    )
  }
  return response
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError
}

export function getApiErrorDetail(err: unknown): string | undefined {
  if (!isApiError(err)) return undefined
  const body = err.body as Record<string, unknown> | null
  return typeof body?.detail === "string" ? body.detail : undefined
}

/** 取得 FastAPI 422 驗證錯誤陣列中的所有 msg（`detail` 為字串時回傳單元素陣列）。 */
export function getApiErrorMessages(err: unknown): string[] {
  if (!isApiError(err)) return []
  const detail = (err.body as Record<string, unknown> | null)?.detail
  if (typeof detail === 'string') return [detail]
  if (!Array.isArray(detail)) return []
  return detail.flatMap((d) => {
    const msg = (d as { msg?: unknown } | null)?.msg
    return typeof msg === 'string' ? [msg] : []
  })
}

export type Paths = paths
