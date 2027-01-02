import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as api from "@/lib/api/items-bulk"
import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import { CsvPanel, IMPORT_COLUMNS, sampleCsv } from "./csv-panel"

vi.mock("@/lib/preferences/use-preferences", () => ({
  usePreferences: () => ({ data: { currency: "TWD" } }),
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/api/items-bulk", () => ({
  csvLanguage: (locale: string) => (locale === "zh-TW" ? "zh-TW" : "en"),
  downloadItemsCsv: vi.fn(),
  fetchImportTemplate: vi.fn(),
  importItemsCsv: vi.fn(),
}))

const groups = vi.hoisted(() => ({ data: [] as unknown[] }))
vi.mock("@/lib/hooks/use-groups", () => ({ useGroups: () => ({ data: groups.data }) }))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

const t = enMessages.settings.csv

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <CsvPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("CsvPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    groups.data = []
    vi.mocked(api.downloadItemsCsv).mockResolvedValue(undefined)
    vi.mocked(api.importItemsCsv).mockResolvedValue({
      total_rows: 2,
      created_count: 2,
      errors: [],
    } as never)
  })

  it("downloads the csv export", async () => {
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: t.downloadCsv }))

    await waitFor(() => {
      // 欄名跟著介面語言；沒有家庭群組時只匯出自己的
      expect(vi.mocked(api.downloadItemsCsv)).toHaveBeenCalledWith("jwt", { lang: "en", scope: "mine" })
    })
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(t.toast.exportDone)
    expect(screen.queryByRole("checkbox", { name: t.includeFamily })).not.toBeInTheDocument()
  })

  it("can include items the family shares when the account is in a family group", async () => {
    groups.data = [{ id: "g1", name: "Home", is_owner: true, member_count: 2 }]
    renderPanel()

    fireEvent.click(screen.getByRole("checkbox", { name: t.includeFamily }))
    fireEvent.click(screen.getByRole("button", { name: t.downloadCsv }))

    await waitFor(() => {
      expect(vi.mocked(api.downloadItemsCsv)).toHaveBeenCalledWith("jwt", { lang: "en", scope: "visible" })
    })
  })

  it("builds the sample from the server's import template, with a fallback to the built-in columns", () => {
    const example = t.sampleRow.split("|")
    const zhHeader = "\uFEFF名稱,說明,條碼,數量,低庫存提醒門檻,成本,幣別,分類,位置,倉庫,標籤,備註,最愛,單位,到期日\r\n"
    expect(sampleCsv("TWD", example, zhHeader).split("\r\n")[0]).toBe("\uFEFF名稱,說明,條碼,數量,低庫存提醒門檻,成本,幣別,分類,位置,倉庫,標籤,備註,最愛,單位,到期日")
    // 伺服器的欄數和內建的對不上時，不拿它配示範列
    expect(sampleCsv("TWD", example, "a,b,c").replace("\uFEFF", "").split("\r\n")[0]).toBe(IMPORT_COLUMNS.join(","))
  })

  it("imports a csv file and shows the summary", async () => {
    const { container } = renderPanel()

    const file = new File(["name\n"], "items.csv", { type: "text/csv" })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(vi.mocked(api.importItemsCsv)).toHaveBeenCalledWith(file, "jwt")
    })
    expect(await screen.findByText("2 rows: 2 imported, 0 not imported.")).toBeInTheDocument()
    // toast 由 next-intl 內插 count 後以單一引數呼叫。
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1)
  })

  it("offers a sample file instead of printing the column list", () => {
    renderPanel()

    expect(screen.queryByText(/location_floor/)).not.toBeInTheDocument()
    // 範本欄位＝匯出欄位去掉唯讀欄（csv_service.TEMPLATE_COLUMNS）
    expect([...IMPORT_COLUMNS]).toEqual([
      "name", "description", "barcode", "quantity", "min_quantity", "cost", "currency", "category_name",
      "location_path", "warehouse_name", "tag_names", "notes", "is_favorite", "unit", "expiry_date",
    ])
    expect(screen.getByRole("button", { name: t.downloadSample })).toBeInTheDocument()
    const lines = sampleCsv("JPY", t.sampleRow.split("|")).replace("\uFEFF", "").trim().split("\r\n")
    expect(lines[0]).toBe(IMPORT_COLUMNS.join(","))
    const cells = lines[1]!.split(",")
    expect(cells).toHaveLength(IMPORT_COLUMNS.length)
    expect(cells[IMPORT_COLUMNS.indexOf("currency")]).toBe("JPY")
  })

  it("says what the file must contain before a file is chosen", () => {
    renderPanel()
    const list = screen.getByRole("list", { name: t.requirements.title })
    expect(list).toHaveTextContent("Every row needs an item name (name).")
    expect(list).toHaveTextContent("TWD")
  })

  it("explains each failed row in plain language, never the server's raw text", async () => {
    vi.mocked(api.importItemsCsv).mockResolvedValue({
      total_rows: 4,
      created_count: 1,
      errors: [
        { row: 2, reason: "name is required" },
        { row: 3, reason: "invalid literal for int() with base 10: 'abc'" },
        { row: 4, field: "cost", code: "invalid_number" },
        // 新的格式：使用者填的值在 value，reason 不再帶 Python 例外文字
        { row: 5, field: "quantity", code: "invalid_integer", value: "twelve", reason: "quantity must be a whole number" },
        { row: 6, field: "expiry_date", code: "invalid_date", value: "next week", reason: "expiry_date must be YYYY-MM-DD" },
        { row: 7, field: "expiry_date", code: "expiry_needs_quantity", value: "2027-01-01", reason: "expiry_date needs quantity >= 1" },
        { row: 8, field: "is_favorite", code: "invalid_boolean", value: "maybe", reason: "is_favorite must be true or false" },
        { row: 9, field: "min_quantity", code: "too_large", value: "99999999999", reason: "min_quantity is too large" },
      ],
    } as never)
    const { container } = renderPanel()

    const file = new File(["name\n"], "items.csv", { type: "text/csv" })
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    })

    const errors = await screen.findByRole("list", { name: t.summary.errorsLabel })
    expect(errors).toHaveTextContent("Row 2: The item name (name) is missing.")
    expect(errors).toHaveTextContent("Row 3: Quantity (quantity) or minimum stock (min_quantity) must be a whole number; this row has “abc”.")
    expect(errors).toHaveTextContent("Row 4: Cost (cost) must be a number from 0 with at most two decimals.")
    expect(errors).toHaveTextContent("Row 5: Quantity (quantity) must be a whole number; this row has “twelve”.")
    expect(errors).toHaveTextContent("Row 6: Expiry date (expiry_date) must be YYYY-MM-DD; this row has “next week”.")
    expect(errors).toHaveTextContent("Row 7: A row with an expiry date (expiry_date) needs a quantity (quantity) of 1 or more.")
    expect(errors).toHaveTextContent("Row 8: Favourite (is_favorite) must be yes or no; this row has “maybe”.")
    expect(errors).toHaveTextContent("Row 9: The number in Minimum stock (min_quantity) is too large.")
    expect(errors).not.toHaveTextContent("invalid literal")
    expect(errors).not.toHaveTextContent("must be a whole number;  ")
    expect(errors).not.toHaveTextContent("needs quantity >= 1")
    expect(screen.getByText(t.summary.fixHint)).toBeInTheDocument()
  })

  it("lists the rows that failed", async () => {
    vi.mocked(api.importItemsCsv).mockResolvedValue({
      total_rows: 1,
      created_count: 0,
      errors: [{ row: 2, reason: "name is required" }],
    } as never)
    const { container } = renderPanel()

    const file = new File(["name\n"], "items.csv", { type: "text/csv" })
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    })

    expect(await screen.findByText("Row 2: The item name (name) is missing.")).toBeInTheDocument()
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(t.toast.importFailedWithErrors)
  })
})

describe("CsvPanel read-only viewer (Phase 30)", () => {
  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("keeps export but hides import for viewers", () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "viewer-1", is_read_only: true } as never })
    renderPanel()
    expect(screen.getByRole("button", { name: t.downloadCsv })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t.selectCsvImport })).not.toBeInTheDocument()
  })

  it("keeps export and import for writers (zero regression)", () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "writer-1", is_read_only: false } as never })
    renderPanel()
    expect(screen.getByRole("button", { name: t.downloadCsv })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t.selectCsvImport })).toBeInTheDocument()
  })
})
