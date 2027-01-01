import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import * as api from "@/lib/api/asset-export"
import { ApiError } from "@/lib/api/client"
import enMessages from "@/messages/en.json"
import zhMessages from "@/messages/zh-TW.json"

import { AssetExportPanel } from "./asset-export-panel"

vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))
vi.mock("@/lib/hooks/use-is-mobile", () => ({ useIsMobile: () => false }))
vi.mock("@/lib/hooks/use-locations", () => ({ useLocations: () => ({ data: [] }) }))
vi.mock("@/lib/hooks/use-categories", () => ({
  useCategories: () => ({ data: [{ id: 1, name: "Appliances", children: [] }] }),
}))
vi.mock("@/lib/api/asset-export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/asset-export")>()),
  getAssetInventorySummary: vi.fn(),
  getAssetInventoryFile: vi.fn(),
  saveBlob: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const t = enMessages.assetExport

const summary: api.AssetInventorySummary = {
  item_count: 12,
  total_value: "249490.00",
  currency: "TWD",
  unpriced_items: 1,
  hidden_value_items: 0,
  pdf_limit: 1000,
  csv_limit: 5000,
  photo_limit: 300,
}

const file = (name: string, itemCount = 12, listedCount = 12): api.AssetInventoryFile => ({
  blob: new Blob(["x"]),
  filename: name,
  itemCount,
  listedCount,
})

function openDialog(locale: "en" | "zh-TW" = "en") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={locale} messages={locale === "en" ? enMessages : zhMessages}>
        <AssetExportPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  const messages = locale === "en" ? enMessages : zhMessages
  fireEvent.click(screen.getByRole("button", { name: messages.assetExport.open }))
  return screen.getByRole("dialog", { name: messages.assetExport.dialogTitle })
}

describe("AssetExportDialog", () => {
  beforeEach(() => {
    vi.mocked(api.getAssetInventorySummary).mockReset().mockResolvedValue(summary)
    vi.mocked(api.getAssetInventoryFile).mockReset()
    vi.mocked(api.saveBlob).mockReset()
    vi.mocked(toast.success).mockReset()
  })

  it("stays closed until the entry point is used", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={enMessages}>
          <AssetExportPanel />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    )
    expect(screen.getByText(t.title)).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(api.getAssetInventorySummary).not.toHaveBeenCalled()
  })

  it("previews the matching items and downloads the PDF", async () => {
    vi.mocked(api.getAssetInventoryFile).mockResolvedValue(file("asset-inventory-20270101.pdf"))
    const dialog = openDialog()

    expect(await within(dialog).findByText("12 items")).toBeInTheDocument()
    expect(within(dialog).getByText(/NT\$249,490/)).toBeInTheDocument()
    expect(
      within(dialog).getByText("1 item has no cost recorded and is not in the total."),
    ).toBeInTheDocument()
    expect(api.getAssetInventorySummary).toHaveBeenCalledWith(
      api.DEFAULT_ASSET_EXPORT_FILTERS,
      "jwt",
    )

    fireEvent.click(within(dialog).getByRole("button", { name: t.downloadPdf }))

    await waitFor(() => expect(api.saveBlob).toHaveBeenCalledTimes(1))
    expect(api.getAssetInventoryFile).toHaveBeenCalledWith(
      "pdf",
      api.DEFAULT_ASSET_EXPORT_FILTERS,
      "en",
      "jwt",
    )
    expect(vi.mocked(api.saveBlob).mock.calls[0]?.[1]).toBe("asset-inventory-20270101.pdf")
    expect(toast.success).toHaveBeenCalledWith("Downloaded asset-inventory-20270101.pdf")
  })

  it("applies scope, asset-file and value filters to the preview and the CSV", async () => {
    vi.mocked(api.getAssetInventoryFile).mockResolvedValue(file("asset-inventory.csv", 1200, 1000))
    const dialog = openDialog()
    await within(dialog).findByText("12 items")

    fireEvent.click(within(dialog).getByRole("radio", { name: t.scope.visible }))
    fireEvent.click(within(dialog).getByRole("checkbox", { name: t.withAssetFile }))
    fireEvent.change(within(dialog).getByLabelText(t.minValue), { target: { value: "5000" } })

    const expected: api.AssetExportFilters = {
      scope: "visible",
      locationId: null,
      categoryId: null,
      minValue: "5000",
      withAssetFile: true,
    }
    await waitFor(() =>
      expect(api.getAssetInventorySummary).toHaveBeenLastCalledWith(expected, "jwt"),
    )

    fireEvent.click(within(dialog).getByRole("button", { name: t.downloadCsv }))

    await waitFor(() =>
      expect(api.getAssetInventoryFile).toHaveBeenCalledWith("csv", expected, "en", "jwt"),
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Downloaded asset-inventory.csv with 1,000 of 1,200 items",
      ),
    )
  })

  it("rejects an invalid minimum value before any request", async () => {
    const dialog = openDialog()
    await within(dialog).findByText("12 items")
    vi.mocked(api.getAssetInventorySummary).mockClear()

    fireEvent.change(within(dialog).getByLabelText(t.minValue), { target: { value: "-5" } })

    expect(within(dialog).getAllByText(t.minValueInvalid).length).toBeGreaterThan(0)
    expect(within(dialog).getByLabelText(t.minValue)).toHaveAttribute("aria-invalid", "true")
    expect(within(dialog).getByRole("button", { name: t.downloadPdf })).toBeDisabled()
    expect(within(dialog).getByRole("button", { name: t.downloadCsv })).toBeDisabled()
    await new Promise((resolve) => setTimeout(resolve, 450))
    expect(api.getAssetInventorySummary).not.toHaveBeenCalled()
  })

  it("explains an empty result and disables the downloads", async () => {
    vi.mocked(api.getAssetInventorySummary).mockResolvedValue({ ...summary, item_count: 0 })
    const dialog = openDialog()

    expect(await within(dialog).findByText(t.preview.empty)).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: t.downloadPdf })).toBeDisabled()
    expect(within(dialog).getByRole("button", { name: t.downloadCsv })).toBeDisabled()
  })

  it("warns when the result exceeds the export limits", async () => {
    vi.mocked(api.getAssetInventorySummary).mockResolvedValue({ ...summary, item_count: 1500 })
    const dialog = openDialog()

    expect(await within(dialog).findByText(/up to 1,000 items/)).toBeInTheDocument()
    expect(within(dialog).getByText(/up to 300 photos/)).toBeInTheDocument()
  })

  it("keeps the filters and offers another try when the export fails", async () => {
    vi.mocked(api.getAssetInventoryFile)
      .mockRejectedValueOnce(new ApiError(500, {}))
      .mockRejectedValueOnce(new ApiError(503, {}))
    const dialog = openDialog()
    await within(dialog).findByText("12 items")
    fireEvent.click(within(dialog).getByRole("radio", { name: t.scope.visible }))

    fireEvent.click(within(dialog).getByRole("button", { name: t.downloadPdf }))
    expect(await within(dialog).findByText(t.failed)).toHaveAttribute("role", "alert")
    expect(within(dialog).getByRole("radio", { name: t.scope.visible })).toBeChecked()
    expect(api.saveBlob).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole("button", { name: t.downloadPdf }))
    expect(await within(dialog).findByText(t.busy)).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: t.downloadPdf })).toBeEnabled()
  })

  it("lets the preview be retried after an error", async () => {
    vi.mocked(api.getAssetInventorySummary)
      .mockRejectedValueOnce(new ApiError(500, {}))
      .mockResolvedValue(summary)
    const dialog = openDialog()

    expect(await within(dialog).findByText(t.preview.error)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: t.preview.retry }))

    expect(await within(dialog).findByText("12 items")).toBeInTheDocument()
  })

  it("renders the Traditional Chinese copy", async () => {
    const dialog = openDialog("zh-TW")

    expect(await within(dialog).findByText("12 件物品")).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "下載 PDF" })).toBeEnabled()
    expect(within(dialog).getByRole("radio", { name: "只有我的物品" })).toBeChecked()
  })
})
