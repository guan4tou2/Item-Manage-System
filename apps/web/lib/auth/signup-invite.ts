export const SIGNUP_INVITE_KEY = "ims.signupInvite"

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** 註冊邀請連結：token 放在網址片段，不會送到伺服器，也不會進 log。 */
export function signupInviteLink(origin: string, token: string): string {
  return `${origin}/signup#invite=${token}`
}

/**
 * 讀取 `#invite=<token>`，存進 sessionStorage 後把片段從網址列移除
 * （避免留在瀏覽紀錄或被複製出去）。回傳目前可用的邀請 token。
 */
export function captureSignupInvite(): string | null {
  const hash = window.location.hash
  if (hash.startsWith("#invite=")) {
    const token = hash.slice("#invite=".length)
    if (TOKEN_PATTERN.test(token)) sessionStorage.setItem(SIGNUP_INVITE_KEY, token)
    window.history.replaceState(null, "", window.location.pathname + window.location.search)
  }
  const stored = sessionStorage.getItem(SIGNUP_INVITE_KEY)
  return stored && TOKEN_PATTERN.test(stored) ? stored : null
}

/** 從家庭邀請頁改走「建立帳號」：同一條邀請帶到註冊頁。 */
export function startSignupWith(token: string): void {
  if (TOKEN_PATTERN.test(token)) sessionStorage.setItem(SIGNUP_INVITE_KEY, token)
}

export function clearSignupInvite(): void {
  sessionStorage.removeItem(SIGNUP_INVITE_KEY)
}

/** 只接受站內相對路徑，其餘回 null（與後端 `safe_next_path` 相同的規則）。 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || value.length > 512) return null
  if (!value.startsWith("/") || value.startsWith("//")) return null
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null
  // 瀏覽器會收掉 `.`、`..` 與 `%2e`：`/%2e//evil.example` 會變成 `//evil.example`，也就是別的網站。
  // 所以看的是收完之後的結果，而且收完要跟原本一樣。
  const pathname = value.split(/[?#]/)[0] ?? ""
  let decoded: string
  try { decoded = decodeURIComponent(pathname) } catch { return null }
  if (decoded.includes("//") || decoded.includes("\\") || /(^|\/)\.\.?(\/|$)/.test(decoded)) return null
  return value
}
