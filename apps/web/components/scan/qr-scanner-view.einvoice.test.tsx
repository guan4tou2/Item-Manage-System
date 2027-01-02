import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { SPEC_LEFT, SPEC_RIGHT } from "@/lib/scan/einvoice-fixtures"
import enMessages from "@/messages/en.json"

import { QrScannerView } from "./qr-scanner-view"

/** 掃描頁的電子發票分支（Phase 56）：與條碼／物品 QR 的既有分流互不干擾。 */

const nav = vi.hoisted(() => {
  const push = vi.fn()
  return { push, router: { push } }
})
vi.mock("next/navigation", () => ({ useRouter: () => nav.router }))

const engine = vi.hoisted(() => ({ create: vi.fn(), stop: vi.fn() }))
vi.mock("@/lib/scan/barcode-engine", () => ({
  createBarcodeEngine: (...args: unknown[]) => engine.create(...args),
}))

const lookup = vi.hoisted(() => ({ use: vi.fn() }))
vi.mock("@/lib/hooks/use-barcode-lookup", () => ({
  useBarcodeLookup: (code: string | null) => lookup.use(code),
}))

const api = vi.hoisted(() => ({ parse: vi.fn(), import: vi.fn() }))
vi.mock("@/lib/api/einvoice", () => ({
  parseEinvoice: (...args: unknown[]) => api.parse(...args),
  importEinvoice: (...args: unknown[]) => api.import(...args),
}))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }))

const ITEMS = [
  { name: "乾電池", quantity: "1", unit_price: "105", subtotal: "105.00", importable: true },
  { name: "口罩", quantity: "1", unit_price: "210", subtotal: "210.00", importable: true },
  { name: "牛奶", quantity: "1", unit_price: "25", subtotal: "25.00", importable: true },
]

function previewFor(codes: string[]) {
  const both = codes.length === 2
  return {
    invoice_number: "AB11223344",
    invoice_date: "2013-05-23",
    seller_tax_id: "01234567",
    buyer_tax_id: null,
    currency: "TWD",
    total: "340",
    sales_amount: "324",
    item_total: both ? "340.00" : "105.00",
    discount: null,
    tax: null,
    balance_status: both ? "balanced" : "discrepancy",
    discrepancy: both ? "0.00" : "235.00",
    items: both ? ITEMS : ITEMS.slice(0, 1),
    importable_count: both ? 3 : 1,
    recorded_count: 3,
    total_count: 3,
    has_right: both,
    needs_right: !both,
    truncated: !both,
    note: null,
    warnings: [],
    duplicate_receipt_id: null,
  }
}

function mount() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <QrScannerView />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

/** 最近一次啟動的掃描引擎所收到的 onDecode。 */
async function decoder(started: number) {
  await waitFor(() => expect(engine.create).toHaveBeenCalledTimes(started))
  return engine.create.mock.calls[started - 1]?.[1] as (text: string) => void
}

describe("QrScannerView e-invoice branch", () => {
  beforeEach(() => {
    nav.push.mockReset()
    engine.create.mockReset()
    engine.stop.mockReset()
    engine.create.mockResolvedValue({ stop: engine.stop })
    lookup.use.mockReset()
    lookup.use.mockReturnValue({ data: undefined, isFetching: false, isError: false, refetch: vi.fn() })
    api.parse.mockReset()
    api.parse.mockImplementation(async (codes: string[]) => previewFor(codes))
    api.import.mockReset()
    api.import.mockResolvedValue({ receipt_id: "r1", truncated: false, created: [{}, {}, {}] })
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn() },
    })
  })

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined })
  })

  it("scans left then right, previews the invoice and imports only after confirmation", async () => {
    mount()
    const first = await decoder(1)

    act(() => first(SPEC_LEFT))

    expect(await screen.findByText(/Scan the right QR code next/)).toBeInTheDocument()
    expect(screen.getByTestId("einvoice-panel")).toBeInTheDocument()
    // 相機重新啟動以讀取第二個條碼
    const second = await decoder(2)

    act(() => second(SPEC_RIGHT))

    expect(await screen.findByText("牛奶")).toBeInTheDocument()
    expect(api.parse).toHaveBeenLastCalledWith([SPEC_LEFT, SPEC_RIGHT], "token")
    expect(api.import).not.toHaveBeenCalled()
    // 兩個條碼都到齊後不再續掃
    expect(engine.create).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole("button", { name: "Import 3 items as drafts" }))

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/items/drafts"))
    expect(api.import).toHaveBeenCalledWith([SPEC_LEFT, SPEC_RIGHT], null, "token")
  })

  it("accepts the right code first", async () => {
    mount()
    const first = await decoder(1)

    act(() => first(SPEC_RIGHT))

    expect(await screen.findByText(/Now scan the QR code on the left/)).toBeInTheDocument()
    expect(api.parse).not.toHaveBeenCalled()
    const second = await decoder(2)

    act(() => second(SPEC_LEFT))

    expect(await screen.findByText("牛奶")).toBeInTheDocument()
    expect(api.parse).toHaveBeenCalledWith([SPEC_LEFT, SPEC_RIGHT], "token")
  })

  it("does not treat e-invoice codes as barcodes, item links or search text", async () => {
    mount()
    const first = await decoder(1)

    act(() => first(SPEC_LEFT))
    await screen.findByTestId("einvoice-panel")

    expect(lookup.use.mock.calls.every(([code]) => code === null)).toBe(true)
    expect(nav.push).not.toHaveBeenCalled()
    expect(screen.queryByText(/Last decoded/i)).not.toBeInTheDocument()
    expect(screen.queryByText(SPEC_LEFT)).not.toBeInTheDocument()
  })

  it("returns to normal scanning when cancelled", async () => {
    mount()
    const first = await decoder(1)
    act(() => first(SPEC_LEFT))
    await screen.findByText(/Scan the right QR code next/)
    await decoder(2)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByTestId("einvoice-panel")).not.toBeInTheDocument())
    // 相機已經為了右方條碼重新啟動，取消後接著掃即可，不必再啟動一次
    const current = await decoder(2)
    act(() => current("4710085200016"))
    await waitFor(() => expect(lookup.use).toHaveBeenLastCalledWith("4710085200016"))
  })
})
