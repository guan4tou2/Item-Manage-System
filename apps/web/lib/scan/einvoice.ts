/**
 * 電子發票證明聯 QR Code 的前端分流（Phase 56）。
 *
 * 這裡只判斷「是不是左／右方條碼」並收集兩個條碼的原文；欄位解析（民國日期、
 * 十六進位金額、品項、編碼）一律交給 API 的 `einvoice_qr`，避免兩份解析器不一致。
 * 格式依財政部《電子發票證明聯一維及二維條碼規格說明》1.9 版：左方條碼前 77 碼
 * 為固定欄位，右方條碼以 `**` 起始。
 */

/** 與 API `MAX_CODE_LENGTH` 相同。 */
export const EINVOICE_MAX_CODE_LENGTH = 4096

// 字軌 10 ＋ 民國日期 7 ＋ 隨機碼 4（B2B 為空白）＋ 銷售額／總計額各 8 碼十六進位
// ＋ 買方／賣方統編各 8 ＋ 加密驗證資訊 24；其後必須是分隔符號或結尾。
const LEFT_RE =
  /^[A-Z]{2}[0-9]{8}[0-9]{7}(?:[0-9]{4}| {4})[0-9A-Fa-f]{16}[0-9]{16}[A-Za-z0-9+/= ]{24}(?::|$)/

export type EinvoiceSide = "left" | "right"

function clean(payload: string): string {
  return payload.replace(/^\uFEFF/, "").replace(/[\r\n]+$/, "")
}

/** 掃到的內容是電子發票的左方或右方條碼；都不是回 `null`。 */
export function classifyEinvoiceQr(payload: string | null | undefined): EinvoiceSide | null {
  if (!payload) return null
  const text = clean(payload)
  if (!text || text.length > EINVOICE_MAX_CODE_LENGTH) return null
  if (text.startsWith("**")) return "right"
  return LEFT_RE.test(text) ? "left" : null
}

export interface EinvoiceCapture {
  left: string | null
  right: string | null
  /** 使用者選擇不掃右方條碼，只匯入左方已記載的品項。 */
  skipRight: boolean
  /** 每次收到電子發票條碼（含重複掃到同一個）就加一，供掃描器判斷是否續掃。 */
  nonce: number
}

export const EMPTY_CAPTURE: EinvoiceCapture = {
  left: null,
  right: null,
  skipRight: false,
  nonce: 0,
}

export type CaptureAction =
  | { type: "scan"; payload: string }
  | { type: "skipRight" }
  | { type: "reset" }

export function captureReducer(state: EinvoiceCapture, action: CaptureAction): EinvoiceCapture {
  if (action.type === "reset") return EMPTY_CAPTURE
  if (action.type === "skipRight") return { ...state, skipRight: true }
  const side = classifyEinvoiceQr(action.payload)
  if (side === null) return state
  const payload = clean(action.payload)
  const nonce = state.nonce + 1
  if (side === "right") return { ...state, right: payload, nonce }
  if (state.left === payload) return { ...state, nonce }
  // 換了另一張發票的左方條碼：先前讀到的右方條碼不屬於它
  if (state.left !== null) return { left: payload, right: null, skipRight: false, nonce }
  return { ...state, left: payload, nonce }
}

/** 送給 API 的條碼陣列；尚未讀到左方條碼時為 `null`。 */
export function captureCodes(state: Pick<EinvoiceCapture, "left" | "right">): string[] | null {
  if (state.left === null) return null
  return state.right === null ? [state.left] : [state.left, state.right]
}

/** 字軌號碼的慣用寫法（AB-12345678）。 */
export function formatInvoiceNumber(value: string): string {
  return value.length === 10 ? `${value.slice(0, 2)}-${value.slice(2)}` : value
}
