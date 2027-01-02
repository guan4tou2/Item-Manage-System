import { listWebPushSubscriptions, removeWebPushSubscription } from "@/lib/api/channels"
import { API_BASE } from "@/lib/api/client"

const PENDING_KEY = "ims.signOutPending"

/**
 * 登出時連不到伺服器，httpOnly 的 refresh cookie 就清不掉。先記下來，
 * 連得上時再補登出一次，這台裝置上才不會留著上一個人的登入狀態。
 */
export function markSignOutPending(): void {
  try { localStorage.setItem(PENDING_KEY, "1") } catch { /* 無法儲存時只是不會自動補登出 */ }
}

/** 已經登出，或有人重新登入（cookie 已換成新的）。 */
export function clearSignOutPending(): void {
  try { localStorage.removeItem(PENDING_KEY) } catch { /* 同上 */ }
}

export async function finishPendingSignOut(): Promise<void> {
  try {
    if (localStorage.getItem(PENDING_KEY) !== "1") return
    const res = await fetch(`${API_BASE}/auth/logout`, { method: "POST", credentials: "include" })
    if (res.ok) clearSignOutPending()
  } catch { /* 還是連不到：下次開啟或恢復連線時再試 */ }
}

/** 停掉這個瀏覽器的推播：登出之後，別人用這台裝置不該再看到上一個人的通知。 */
export async function stopBrowserPush(token: string | null, timeoutMs = 1500): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return
  const stop = async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    const subscription = await registration?.pushManager?.getSubscription()
    if (!subscription) return
    await subscription.unsubscribe()
    // 伺服器上的登記也刪掉，設定頁才不會列出已經收不到的瀏覽器
    const rows = token ? await listWebPushSubscriptions(token) : []
    const row = rows.find((entry) => entry.endpoint === subscription.endpoint)
    if (row) await removeWebPushSubscription(row.id, token)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([stop(), new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs) })])
  } catch { /* 停不掉也要繼續登出 */ } finally { clearTimeout(timer) }
}
