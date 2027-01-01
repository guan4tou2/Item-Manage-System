import { render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { NextIntlClientProvider } from "next-intl"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import type { DraftRead } from "@/lib/api/ai-drafts"
import type { ReceiptRead, ReceiptSnapshot } from "@/lib/api/ai-receipts"
import enMessages from "@/messages/en.json"

import { DraftCard } from "./draft-card"
import { ReceiptDetail } from "./receipt-detail"
import { ReceiptGroupHeader } from "./receipt-group-header"

/** 電子發票匯入的收據（Phase 56）在既有收據元件上的呈現。 */

const state = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))
vi.mock("@/lib/auth/use-readonly", () => ({ useReadOnly: () => false }))
vi.mock("@/lib/hooks/use-ai-receipts", () => ({ useReceipt: () => state.query }))
vi.mock("./receipt-review-actions", () => ({ ReceiptReviewActions: () => null }))
vi.mock("@/components/common/auth-image", () => ({
  AuthImage: ({ fallback }: { fallback: ReactNode }) => fallback,
}))
vi.mock("@/lib/hooks/use-ai-drafts", () => ({
  useSuggestClassification: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock("@/lib/hooks/use-locations", () => ({ useLocations: () => ({ data: [] }) }))
vi.mock("@/lib/hooks/use-is-mobile", () => ({ useIsMobile: () => false }))

const snapshot = {
  merchant: null,
  purchased_at: "2013-05-23",
  currency: "TWD",
  total: "340.00",
  item_total: "340.00",
  discrepancy: "0.00",
  calculated_total: "340.00",
  balance_status: "balanced",
  page_count: 1,
  truncated: false,
  origin: "einvoice",
  invoice_number: "AB11223344",
  seller_tax_id: "01234567",
} as ReceiptSnapshot

function wrap(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("e-invoice receipts in the existing receipt UI", () => {
  it("group header shows the seller tax ID and invoice number instead of a page count", () => {
    wrap(<ReceiptGroupHeader receiptId="r1" review={null} snapshot={snapshot} itemCount={3} />)

    expect(screen.getByText("Tax ID 01234567")).toBeInTheDocument()
    expect(screen.getByText("AB-11223344")).toBeInTheDocument()
    expect(screen.getByText(/E-invoice/)).toBeInTheDocument()
    expect(screen.queryByText("1 page(s)")).not.toBeInTheDocument()
    expect(screen.getByText("3 item(s)")).toBeInTheDocument()
  })

  it("group header prefers the store name the user typed", () => {
    wrap(
      <ReceiptGroupHeader
        receiptId="r1"
        review={null}
        snapshot={{ ...snapshot, merchant: "Corner Mart" }}
        itemCount={1}
      />,
    )

    expect(screen.getByText("Corner Mart")).toBeInTheDocument()
    expect(screen.queryByText("Tax ID 01234567")).not.toBeInTheDocument()
  })

  it("receipt page explains there is no photo instead of an image error", () => {
    const data: ReceiptRead = {
      receipt_id: "r1",
      review: null,
      image_id: null,
      snapshot,
      lines: [{ draft_id: "a", index: 0, name: "乾電池", quantity: 1, unit_price: "105", subtotal: "105", status: "ready" }],
    }
    state.query = { data, isPending: false, isError: false }

    wrap(<ReceiptDetail receiptId="r1" />)

    expect(screen.getByText(/Imported from e-invoice QR codes/)).toBeInTheDocument()
    expect(screen.queryByText(enMessages.ai.receipts.detail.imageError)).not.toBeInTheDocument()
  })

  it("draft card labels the source as text rather than as AI output", () => {
    const draft: DraftRead = {
      id: "draft-1",
      source: "receipt",
      status: "ready",
      image_id: null,
      item_id: null,
      error_code: null,
      receipt_id: "r1",
      processed_at: null,
      created_at: "2027-01-01T02:11:03Z",
      payload: {
        version: 1,
        ai: { name: "乾電池", description: null, category_suggestion: null, tag_suggestions: [] },
        history: { category: null, location: null, tags: [] },
        receipt: snapshot,
        receipt_item: { index: 0, quantity: 1, unit_price: "105.00", subtotal: "105.00" },
      },
    }

    wrap(
      <DraftCard
        draft={draft}
        categories={[]}
        locations={[]}
        tagSuggestions={[]}
        onProcess={vi.fn()}
        onAccept={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )

    expect(screen.getByDisplayValue("乾電池")).toBeInTheDocument()
    expect(screen.getByText("E-invoice")).toBeInTheDocument()
    expect(screen.queryByLabelText(enMessages.ai.mark.tooltip)).not.toBeInTheDocument()
  })
})
