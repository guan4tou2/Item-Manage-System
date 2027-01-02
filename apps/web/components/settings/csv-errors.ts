/**
 * 把 CSV 匯入的逐列錯誤換成使用者看得懂的分類。
 *
 * 後端目前回 `{ row, reason }`（reason 是英文原文，甚至是 Python 例外文字）；
 * 之後會改回結構化的 `{ row, field, code }`。兩種都在這裡辨識，畫面只顯示分類後的文案，
 * 不把伺服器原文直接給使用者。
 */
export type CsvRowError = {
  row: number
  reason?: string | null
  field?: string | null
  code?: string | null
}

export type CsvErrorKind =
  | "nameRequired"
  | "missingNameColumn"
  | "encoding"
  | "currency"
  | "integer"
  | "negative"
  | "cost"
  | "generic"

export type CsvErrorView = {
  kind: CsvErrorKind
  /** 出錯的欄位（CSV 欄名）；不確定時為 null。 */
  field: string | null
  /** 使用者填的值或幣別，能取得時才有。 */
  value?: string
  expected?: string
  /** 整個檔案的問題（編碼、欄名列），不屬於某一列。 */
  fileLevel: boolean
}

const INT_REASON = /invalid literal for int\(\) with base 10: '(.*)'/
const CURRENCY_REASON = /currency mismatch: row uses (\S+) but account currency is (\S+)/
const NEGATIVE_REASON = /^(quantity|min_quantity) must be >= 0$/

function fromCode(code: string, field: string | null): CsvErrorKind {
  const c = code.toLowerCase()
  if (c.includes("utf") || c.includes("encoding")) return "encoding"
  if (c.includes("column") || c.includes("header")) return "missingNameColumn"
  if (c.includes("currency")) return "currency"
  if (c.includes("required") || c.includes("missing") || c.includes("empty")) {
    return field === null || field === "name" ? "nameRequired" : "generic"
  }
  if (c.includes("negative") || c.includes("min") || c.includes("range")) return "negative"
  if (field === "cost" || c.includes("decimal") || c.includes("number") || c.includes("cost")) return "cost"
  if (c.includes("int")) return "integer"
  return "generic"
}

export function classifyCsvError(error: CsvRowError): CsvErrorView {
  const field = error.field?.trim() || null
  const reason = error.reason?.trim() ?? ""
  let view: Omit<CsvErrorView, "fileLevel">

  const int = INT_REASON.exec(reason)
  const currency = CURRENCY_REASON.exec(reason)
  const negative = NEGATIVE_REASON.exec(reason)
  if (error.code) {
    view = { kind: fromCode(error.code, field), field }
    if (currency) view = { ...view, value: currency[1], expected: currency[2] }
    else if (int) view = { ...view, value: int[1] }
  } else if (reason === "name is required") view = { kind: "nameRequired", field: "name" }
  else if (reason.startsWith("required column 'name'")) view = { kind: "missingNameColumn", field: "name" }
  else if (reason.startsWith("file not utf-8")) view = { kind: "encoding", field: null }
  else if (currency) view = { kind: "currency", field: "currency", value: currency[1], expected: currency[2] }
  else if (int) view = { kind: "integer", field, value: int[1] }
  else if (negative) view = { kind: "negative", field: negative[1] ?? null }
  else if (reason.startsWith("cost must be")) view = { kind: "cost", field: "cost" }
  else view = { kind: "generic", field }

  return { ...view, fileLevel: view.kind === "encoding" || view.kind === "missingNameColumn" }
}
