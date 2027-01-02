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

  function choose(container: HTMLElement) {
    const file = new File(["name\n"], "items.csv", { type: "text/csv" })
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } })
    return file
  }

  it("checks the file first and imports only after the numbered confirm button", async () => {
    vi.mocked(api.importItemsCsv)
      .mockResolvedValueOnce({
        total_rows: 5,
        created_count: 0,
        would_create: 2,
        skipped_existing: 2,
        skipped_rows: [
          { row: 2, code: "already_exists", name: "Rice 2kg" },
          { row: 3, code: "not_yours", name: "Milk" },
        ],
        errors: [{ row: 4, field: "name", code: "required" }],
      } as never)
      .mockResolvedValueOnce({
        total_rows: 5,
        created_count: 2,
        would_create: 2,
        skipped_existing: 2,
        skipped_rows: [],
        errors: [],
      } as never)
    const { container } = renderPanel()
    const file = choose(container)

    const title = await screen.findByRole("heading", { name: /Check before importing/ })
    expect(title).toHaveTextContent("items.csv")
    expect(title).toHaveFocus()
    expect(vi.mocked(api.importItemsCsv).mock.calls).toEqual([[file, "jwt", { dryRun: true }]])
    expect(screen.getByText("2 items will be added.")).toBeInTheDocument()
    const skipped = screen.getByRole("list", { name: t.preview.skippedLabel })
    expect(skipped).toHaveTextContent("Row 2: Rice 2kg (already exists)")
    expect(skipped).toHaveTextContent("Row 3: Milk (belongs to a family member)")
    expect(screen.getByText("1 row has an error and will not be imported:")).toBeInTheDocument()
    expect(screen.getByText("Row 4: The item name (name) is missing.")).toBeInTheDocument()
    expect(vi.mocked(toast.success)).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Import 2 items" }))
    expect(await screen.findByText("5 rows: 2 added, 2 skipped, 0 with errors.")).toBeInTheDocument()
    expect(vi.mocked(api.importItemsCsv)).toHaveBeenLastCalledWith(file, "jwt")
    expect(screen.queryByRole("button", { name: "Import 2 items" })).not.toBeInTheDocument()
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1)
  })

  it("writes nothing when the preview is cancelled", async () => {
    vi.mocked(api.importItemsCsv).mockResolvedValue({ total_rows: 1, created_count: 0, would_create: 1, errors: [] } as never)
    const { container } = renderPanel()
    choose(container)

    fireEvent.click(await screen.findByRole("button", { name: t.preview.cancel }))
    expect(screen.queryByRole("heading", { name: /Check before importing/ })).not.toBeInTheDocument()
    expect(vi.mocked(api.importItemsCsv)).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: t.selectCsvImport })).toHaveFocus()
  })

  it("offers no import when every row already exists, and lists at most 50 names", async () => {
    vi.mocked(api.importItemsCsv).mockResolvedValue({
      total_rows: 60,
      created_count: 0,
      would_create: 0,
      skipped_existing: 60,
      skipped_rows: Array.from({ length: 60 }, (_, i) => ({ row: i + 2, code: "already_exists", name: `Item ${i}` })),
      errors: [],
    } as never)
    const { container } = renderPanel()
    choose(container)

    expect(await screen.findByText(t.preview.nothing)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument()
    expect(screen.getByText("Row 51: Item 49 (already exists)")).toBeInTheDocument()
    expect(screen.queryByText("Row 52: Item 50 (already exists)")).not.toBeInTheDocument()
    expect(screen.getByText("10 more rows are not listed.")).toBeInTheDocument()
  })

  it("keeps the preview when the import itself fails, so it can be confirmed again", async () => {
    vi.mocked(api.importItemsCsv)
      .mockResolvedValueOnce({ total_rows: 1, created_count: 0, would_create: 1, errors: [] } as never)
      .mockRejectedValueOnce(new Error("boom"))
    const { container } = renderPanel()
    choose(container)

    fireEvent.click(await screen.findByRole("button", { name: "Import 1 item" }))
    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Import 1 item" })).toBeEnabled()
  })

  it("says so when an older server imported at once, and does not offer a second import", async () => {
    const { container } = renderPanel()
    choose(container)

    expect(await screen.findByText(t.summary.noPreview)).toBeInTheDocument()
    expect(screen.getByText("2 rows: 2 added, 0 skipped, 0 with errors.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument()
    expect(vi.mocked(api.importItemsCsv)).toHaveBeenCalledTimes(1)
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
