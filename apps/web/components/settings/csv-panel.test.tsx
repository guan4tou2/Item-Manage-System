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
  downloadItemsCsv: vi.fn(),
  importItemsCsv: vi.fn(),
}))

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
      expect(vi.mocked(api.downloadItemsCsv)).toHaveBeenCalledWith("jwt")
    })
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(t.toast.exportDone)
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
    expect(errors).not.toHaveTextContent("invalid literal")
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
