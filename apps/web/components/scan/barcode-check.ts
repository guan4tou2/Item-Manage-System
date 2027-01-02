/**
 * EAN-13／UPC-A／EAN-8 的檢查碼（GS1 mod 10）。
 *
 * 只用來提醒「可能打錯一碼」（RO-37）：檢查碼不符的號碼仍然照常查詢，
 * 因為家裡自訂的編號不一定遵守這個規則。其他長度回傳 `null`（無從判斷）。
 */
export function checkDigitValid(code: string): boolean | null {
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length)) return null
  const digits = [...code].map(Number)
  const check = digits.pop() as number
  // 從最右邊的資料碼起，權重 3、1 交替
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}
