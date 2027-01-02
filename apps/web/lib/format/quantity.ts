const CJK_START = /^[\u2e80-\u9fff\uf900-\ufaff\u3040-\u30ff]/

/**
 * 數量與單位的唯一寫法（DESIGN.md §4、§7.2）：數字加千分位；單位是中文字時緊接數字
 * （間距交給 `text-autospace`），是英數時空一格（`2 kg`）。沒有單位就只有數字。
 */
export function formatQuantity(
  quantity: number | string | null | undefined,
  unit: string | null | undefined,
  /** 只影響千分位符號；zh-TW 與 en 相同，不在元件裡時可省略。 */
  locale = 'zh-TW',
): string {
  const value = typeof quantity === 'string' ? Number(quantity) : quantity
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value)
  const label = unit?.trim()
  if (!label) return number
  return CJK_START.test(label) ? `${number}${label}` : `${number} ${label}`
}
