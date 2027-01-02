/**
 * AI 入口該不該出現。
 *
 * - 狀態還在查（`isPending`）：先不顯示。預設部署沒有 AI 金鑰，先畫出按鈕、查到
 *   「沒有設定」再拿掉，會讓按鈕在每次載入時閃一下，也可能在要按下去的瞬間消失。
 * - 查到「沒有設定」：不顯示。
 * - 查到「有設定」，或查不到狀態（請求失敗）：顯示，讓個別功能自己回報錯誤。
 */
export function showAiEntry(status: { enabled: boolean | undefined; isPending: boolean }): boolean {
  if (status.enabled !== undefined) return status.enabled
  return !status.isPending
}
