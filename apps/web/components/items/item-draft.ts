import type { ItemFormValues } from "./item-form"

/** 草稿保留兩週：放太久的內容多半已經不是使用者想要的了。 */
const DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000

/**
 * 讀出還沒儲存的表單內容（RO-05）。
 *
 * 放在 localStorage 而不是 sessionStorage：手機把分頁收掉、登入逾時被帶去登入頁、
 * 或是 PWA 被關掉之後，回來都還在。鍵值帶使用者 id，共用裝置不會看到別人的草稿。
 */
export function readItemDraft(key: string): Partial<ItemFormValues> | null {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? (JSON.parse(raw) as { savedAt?: unknown; values?: unknown }) : null
    if (!parsed || typeof parsed.savedAt !== "number" || !parsed.values || typeof parsed.values !== "object") return null
    if (Date.now() - parsed.savedAt > DRAFT_TTL_MS) {
      localStorage.removeItem(key)
      return null
    }
    return parsed.values as Partial<ItemFormValues>
  } catch {
    return null
  }
}

export function discardItemDraft(key: string) {
  try { localStorage.removeItem(key) } catch { /* 儲存空間不可用 */ }
}

export function writeItemDraft(key: string, values: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), values }))
  } catch { /* 儲存空間不可用時只是少了還原功能 */ }
}

/** 新增物品草稿的鍵；物品清單用同一個鍵提醒「有一筆還沒儲存」。 */
export function newItemDraftKey(ownerId: string) {
  return `ims-item-draft:new:${ownerId}`
}
