/**
 * 家庭邀請連結（`/join#<token>`）在登入或註冊期間的暫存。
 *
 * token 放在 sessionStorage（只存在這個分頁），另外記下「何時存的」與「已經給哪個帳號看過」：
 * - 同一個分頁裡換了帳號，前一個人留下的邀請不會跟著新帳號跑到 `/join`。
 * - 邀請本身 24 小時失效，暫存超過這個時間就丟掉。
 */
/** 家庭邀請連結：token 放在網址片段，不會送到伺服器，也不會進 log。 */
export function householdInviteLink(origin: string, token: string): string {
  return `${origin}/join#${token}`
}

export const HOUSEHOLD_INVITE_KEY = "ims.householdInvite"
const META_KEY = "ims.householdInvite.meta"
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const MAX_AGE_MS = 24 * 60 * 60 * 1000

interface InviteMeta {
  savedAt: number
  /** 已經在 `/join` 向哪個登入帳號顯示過；null 代表還沒有人登入看過。 */
  shownTo: string | null
}

function readMeta(): InviteMeta | null {
  try {
    const raw = sessionStorage.getItem(META_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<InviteMeta>
    if (typeof parsed.savedAt !== "number") return null
    return { savedAt: parsed.savedAt, shownTo: typeof parsed.shownTo === "string" ? parsed.shownTo : null }
  } catch {
    return null
  }
}

function writeMeta(meta: InviteMeta): void {
  sessionStorage.setItem(META_KEY, JSON.stringify(meta))
}

/** 目前暫存的 token；格式不符或超過 24 小時就清掉。 */
function readToken(): string | null {
  const token = sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)
  if (!token) return null
  const meta = readMeta()
  if (!TOKEN_PATTERN.test(token) || (meta !== null && Date.now() - meta.savedAt > MAX_AGE_MS)) {
    clearHouseholdInvite()
    return null
  }
  return token
}

export function clearHouseholdInvite(): void {
  sessionStorage.removeItem(HOUSEHOLD_INVITE_KEY)
  sessionStorage.removeItem(META_KEY)
}

/**
 * `/join` 載入時呼叫：把網址片段的 token 存起來並從網址列移除
 * （避免留在瀏覽紀錄或被複製出去）。
 */
export function captureHouseholdInvite(): void {
  const fragment = window.location.hash.slice(1)
  if (!TOKEN_PATTERN.test(fragment)) return
  sessionStorage.setItem(HOUSEHOLD_INVITE_KEY, fragment)
  writeMeta({ savedAt: Date.now(), shownTo: null })
  window.history.replaceState(null, "", window.location.pathname)
}

/**
 * `/join` 要顯示的邀請。`userId` 是目前登入的帳號（未登入傳 null）。
 * 邀請已經給另一個帳號看過時視為不屬於這個人，直接丟掉。
 */
export function pendingHouseholdInvite(userId: string | null): string | null {
  const token = readToken()
  if (!token) return null
  if (userId === null) return token
  const meta = readMeta() ?? { savedAt: Date.now(), shownTo: null }
  if (meta.shownTo !== null && meta.shownTo !== userId) {
    clearHouseholdInvite()
    return null
  }
  if (meta.shownTo === null) writeMeta({ ...meta, shownTo: userId })
  return token
}

/**
 * 登入或註冊完成後要去哪裡。只有「還沒有任何帳號看過」的邀請會把人帶到 `/join`；
 * 已經給前一個帳號看過的邀請在這裡清掉，不會跟著下一個登入的人。
 */
export function postAuthDestination(): "/join" | "/dashboard" {
  const token = readToken()
  if (!token) return "/dashboard"
  if (readMeta()?.shownTo) {
    clearHouseholdInvite()
    return "/dashboard"
  }
  return "/join"
}
