import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { NextIntlClientProvider } from "next-intl"
import { useEffect } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { EinvoicePreview } from "@/lib/api/einvoice"
import { ApiError } from "@/lib/api/client"
import { useEinvoiceCapture, type EinvoiceCaptureState } from "@/lib/hooks/use-einvoice"
import { SPEC_LEFT, SPEC_RIGHT } from "@/lib/scan/einvoice-fixtures"
import enMessages from "@/messages/en.json"

import { EinvoicePanel } from "./einvoice-panel"

const api = vi.hoisted(() => ({ parse: vi.fn(), import: vi.fn() }))
vi.mock("@/lib/api/einvoice", () => ({
  parseEinvoice: (...args: unknown[]) => api.parse(...args),
  importEinvoice: (...args: unknown[]) => api.import(...args),
}))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))

const nav = vi.hoisted(() => {
  const push = vi.fn()
  return { push, router: { push } }
})
vi.mock("next/navigation", () => ({ useRouter: () => nav.router }))

const toast = vi.hoisted(() => ({ success: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

function preview(overrides: Partial<EinvoicePreview> = {}): EinvoicePreview {
  return {
    invoice_number: "AB11223344",
    invoice_date: "2013-05-23",
    seller_tax_id: "01234567",
    buyer_tax_id: null,
    currency: "TWD",
    total: "340",
    sales_amount: "324",
    item_total: "340.00",
    discount: null,
    tax: null,
    balance_status: "balanced",
    discrepancy: "0.00",
    items: [
      { name: "乾電池", quantity: "1", unit_price: "105", subtotal: "105.00", importable: true },
      { name: "口罩", quantity: "1", unit_price: "210", subtotal: "210.00", importable: true },
      { name: "牛奶", quantity: "1", unit_price: "25", subtotal: "25.00", importable: true },
    ],
    importable_count: 3,
    recorded_count: 3,
    total_count: 3,
    has_right: true,
    needs_right: false,
    truncated: false,
    note: null,
    warnings: [],
    duplicate_receipt_id: null,
    ...overrides,
  }
}

const leftOnly = () =>
  preview({
    items: preview().items.slice(0, 1),
    importable_count: 1,
    has_right: false,
    needs_right: true,
    truncated: true,
    balance_status: "discrepancy",
    discrepancy: "235.00",
    item_total: "105.00",
  })

const handle: { capture: EinvoiceCaptureState | null } = { capture: null }
const onScanMore = vi.fn()
const onClose = vi.fn()

function Harness() {
  const capture = useEinvoiceCapture()
  useEffect(() => {
    handle.capture = capture
  })
  return capture.active ? (
    <EinvoicePanel capture={capture} onScanMore={onScanMore} onClose={onClose} />
  ) : (
    <p>idle</p>
  )
}

function mount() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <Harness />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

function scan(payload: string) {
  act(() => {
    handle.capture?.offer(payload)
  })
}

describe("EinvoicePanel", () => {
  beforeEach(() => {
    api.parse.mockReset()
    api.import.mockReset()
    nav.push.mockReset()
    toast.success.mockReset()
    onScanMore.mockReset()
    onClose.mockReset()
    handle.capture = null
  })

  it("stays out of the way until an e-invoice code is read", () => {
    mount()
    scan("4710085200016")

    expect(screen.getByText("idle")).toBeInTheDocument()
    expect(api.parse).not.toHaveBeenCalled()
  })

  it("asks for the left code when the right code is read first", async () => {
    mount()
    scan(SPEC_RIGHT)

    expect(screen.getByRole("status")).toHaveTextContent("Now scan the QR code on the left")
    await waitFor(() => expect(onScanMore).toHaveBeenCalledTimes(1))
    expect(api.parse).not.toHaveBeenCalled()
  })

  it("guides to the right code when the left one does not hold every item", async () => {
    api.parse.mockResolvedValue(leftOnly())
    mount()
    scan(SPEC_LEFT)

    expect(await screen.findByText(/Scan the right QR code next/)).toBeInTheDocument()
    expect(api.parse).toHaveBeenCalledWith([SPEC_LEFT], "token")
    expect(screen.getByText("AB-11223344")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Import 1 item as drafts/ })).not.toBeInTheDocument()
    await waitFor(() => expect(onScanMore).toHaveBeenCalledTimes(1))

    // 又掃到同一個左方條碼：繼續掃描，不重複解析
    scan(SPEC_LEFT)
    await waitFor(() => expect(onScanMore).toHaveBeenCalledTimes(2))
    expect(api.parse).toHaveBeenCalledTimes(1)
  })

  it("shows the parsed invoice after both codes and imports on confirmation", async () => {
    api.parse.mockImplementation(async (codes: string[]) =>
      codes.length === 2 ? preview() : leftOnly(),
    )
    api.import.mockResolvedValue({ receipt_id: "r1", truncated: false, created: [{}, {}, {}] })
    mount()
    scan(SPEC_LEFT)
    await screen.findByText(/Scan the right QR code next/)
    scan(SPEC_RIGHT)

    expect(await screen.findByText("口罩")).toBeInTheDocument()
    expect(api.parse).toHaveBeenLastCalledWith([SPEC_LEFT, SPEC_RIGHT], "token")
    expect(screen.getByText("AB-11223344")).toBeInTheDocument()
    expect(screen.getByText("01234567")).toBeInTheDocument()
    expect(screen.getByText("May 23, 2013")).toBeInTheDocument()
    expect(screen.getByText("NT$340")).toBeInTheDocument()
    expect(screen.getByText("1 × NT$210")).toBeInTheDocument()
    expect(screen.getByTestId("einvoice-items").querySelectorAll("li")).toHaveLength(3)
    // 還沒確認前不會建立任何東西
    expect(api.import).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText("Store name (optional)"), {
      target: { value: " Corner Mart " },
    })
    fireEvent.click(screen.getByRole("button", { name: "Import 3 items as drafts" }))

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/items/drafts"))
    expect(api.import).toHaveBeenCalledWith([SPEC_LEFT, SPEC_RIGHT], "Corner Mart", "token")
    expect(toast.success).toHaveBeenCalledWith("3 drafts created for review")
  })

  it("lets the user import only what the left code holds", async () => {
    api.parse.mockResolvedValue(leftOnly())
    api.import.mockResolvedValue({ receipt_id: "r1", truncated: true, created: [{}] })
    mount()
    scan(SPEC_LEFT)

    fireEvent.click(await screen.findByRole("button", { name: "Import only the items read so far" }))

    expect(screen.getByText(/list only 1 of 3 items/)).toBeInTheDocument()
    expect(screen.getByText(/differs from the invoice total by NT\$235/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Import 1 item as drafts" }))
    await waitFor(() => expect(api.import).toHaveBeenCalledWith([SPEC_LEFT], null, "token"))
  })

  it("links to the existing receipt instead of importing a duplicate", async () => {
    api.parse.mockResolvedValue({ ...leftOnly(), duplicate_receipt_id: "receipt-9" })
    mount()
    scan(SPEC_LEFT)

    expect(await screen.findByText("This invoice has already been imported.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "View the imported invoice" })).toHaveAttribute(
      "href",
      "/items/drafts/receipts/receipt-9",
    )
    expect(screen.queryByRole("button", { name: /as drafts/ })).not.toBeInTheDocument()
    expect(onScanMore).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Scan another" }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("refreshes the preview when the import turns out to be a duplicate", async () => {
    api.parse
      .mockResolvedValueOnce(preview())
      .mockResolvedValue(preview({ duplicate_receipt_id: "receipt-9" }))
    api.import.mockRejectedValue(new ApiError(409, { detail: "einvoice_duplicate" }))
    mount()
    scan(SPEC_LEFT)

    fireEvent.click(await screen.findByRole("button", { name: "Import 3 items as drafts" }))

    expect(await screen.findByText("This invoice has already been imported.")).toBeInTheDocument()
    expect(nav.push).not.toHaveBeenCalled()
  })

  it("keeps the preview and reports a failed import", async () => {
    api.parse.mockResolvedValue(preview())
    api.import.mockRejectedValue(new ApiError(500, null))
    mount()
    scan(SPEC_LEFT)

    fireEvent.click(await screen.findByRole("button", { name: "Import 3 items as drafts" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not process this invoice")
    expect(screen.getByText("口罩")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Import 3 items as drafts" })).toBeEnabled()
  })

  it("explains an unrecognised code without offering a pointless retry", async () => {
    api.parse.mockRejectedValue(new ApiError(422, { detail: "einvoice_invalid" }))
    mount()
    scan(SPEC_LEFT)

    expect(await screen.findByRole("alert")).toHaveTextContent("not a recognisable e-invoice")
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("offers a retry when the preview request fails", async () => {
    api.parse.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(preview())
    mount()
    scan(SPEC_LEFT)

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }))

    expect(await screen.findByText("口罩")).toBeInTheDocument()
  })

  it("marks discount lines and hides the import button when nothing can be stocked", async () => {
    api.parse.mockResolvedValue(
      preview({
        items: [
          { name: "折扣", quantity: "1", unit_price: "-10", subtotal: "-10.00", importable: false },
        ],
        importable_count: 0,
        warnings: ["name_encoding_uncertain"],
      }),
    )
    mount()
    scan(SPEC_LEFT)

    expect(await screen.findByText(/Discount or adjustment/)).toBeInTheDocument()
    expect(screen.getByText(/list no items that can be stocked/)).toBeInTheDocument()
    expect(screen.getByText(/Item names may be garbled/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /as drafts/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Store name (optional)")).not.toBeInTheDocument()
  })
})
