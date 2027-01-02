import { safeNextPath } from "./signup-invite"

const AUTH_PAGES = ["/login", "/signup", "/oauth", "/forgot-password", "/reset-password"]
const SIGNED_OUT_KEY = "ims.signedOut"

/**
 * 登入後要回去的站內路徑（`?next=`）。只接受以單一 `/` 開頭的相對路徑：
 * 絕對網址、`//host`、反斜線、控制字元與登入相關頁面一律回 null，呼叫端改去預設頁。
 */
export function safeReturnPath(value: string | null | undefined): string | null {
  const path = safeNextPath(value)
  if (!path) return null
  // `/a/../../evil`、`/./x` 之類交給瀏覽器正規化前先擋掉
  if (/(^|\/)\.\.?(\/|$|\?|#)/.test(path)) return null
  const pathname = path.split(/[?#]/)[0] ?? ""
  if (pathname === "/" || AUTH_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`))) return null
  return path
}

/** 登入頁網址；帶得回去就加上 `?next=`。 */
export function loginUrl(returnTo?: string | null): string {
  const path = safeReturnPath(returnTo)
  return path ? `/login?next=${encodeURIComponent(path)}` : "/login"
}

/** 目前頁面的登入頁網址（工作階段結束、閒置登出時用）。 */
export function loginUrlForCurrentPage(): string {
  if (typeof window === "undefined") return "/login"
  if (consumeSignedOut()) return "/login"
  return loginUrl(window.location.pathname + window.location.search)
}

/** 登入頁讀取網址上的 `next`。 */
export function readReturnPath(): string | null {
  if (typeof window === "undefined") return null
  return safeReturnPath(new URLSearchParams(window.location.search).get("next"))
}

/**
 * 使用者自己按了登出：下一個登入的人（可能是另一位家人）不該被帶回上一個人的頁面。
 * 登出流程在導向登入頁前呼叫。
 */
export function markSignedOut(): void {
  try {
    sessionStorage.setItem(SIGNED_OUT_KEY, "1")
  } catch {
    // 無法使用 sessionStorage 時最多多帶一個 next，不影響登出
  }
}

/** 登入頁載入、或登出沒有成功時清掉標記。 */
export function clearSignedOut(): void {
  try {
    sessionStorage.removeItem(SIGNED_OUT_KEY)
  } catch {
    // 同上
  }
}

function consumeSignedOut(): boolean {
  try {
    const marked = sessionStorage.getItem(SIGNED_OUT_KEY) === "1"
    sessionStorage.removeItem(SIGNED_OUT_KEY)
    return marked
  } catch {
    return false
  }
}
