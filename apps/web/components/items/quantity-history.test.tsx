import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { QuantityHistory } from "./quantity-history"

const api = vi.hoisted(() => ({ logs: vi.fn() }))
vi.mock("@/lib/api/items", () => ({ listQuantityLogs: (...args: unknown[]) => api.logs(...args) }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))

const log = (id: string, values: Record<string, unknown>) => ({
  id,
  item_id: "item-1",
  user_id: "u1",
  old_quantity: 0,
  new_quantity: 0,
  reason: null,
  created_at: "2026-12-30T08:05:00Z",
  username: "maya",
  delta: 0,
  reason_code: null,
  detail: null,
  ...values,
})

function renderHistory() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <QuantityHistory itemId="item-1" unit="pack" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => vi.clearAllMocks())

// RO-14：誰、為什麼、加減多少、之後剩多少；不把內部原因字串（含批次 id）給使用者看
describe("QuantityHistory", () => {
  it("shows who changed the quantity, why, by how much and the result", async () => {
    api.logs.mockResolvedValue([
      log("1", { old_quantity: 12, new_quantity: 11, delta: -1, reason_code: "inventory:use", reason: "inventory:use" }),
      log("2", { old_quantity: 2, new_quantity: 12, delta: 10, reason_code: "batch:add", reason: "batch:add:6b1f", username: "olivia" }),
      log("3", { old_quantity: 3, new_quantity: 2, delta: -1, reason_code: "stocktake", detail: "Year end", username: null }),
      log("4", { old_quantity: 1, new_quantity: 3, delta: 2, reason_code: "other", detail: "found two more" }),
      log("5", { old_quantity: 0, new_quantity: 1, delta: 1 }),
    ])
    renderHistory()

    const rows = within(await screen.findByTestId("quantity-history")).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("Used")
    expect(rows[0]).toHaveTextContent("maya")
    expect(rows[0]).toHaveTextContent("−1")
    expect(rows[0]).toHaveTextContent("total 11 pack")
    expect(rows[1]).toHaveTextContent("Batch added")
    expect(rows[1]).toHaveTextContent("olivia")
    expect(rows[1]).toHaveTextContent("+10")
    expect(rows[1]).not.toHaveTextContent("6b1f")
    expect(rows[2]).toHaveTextContent("Stocktake “Year end”")
    expect(rows[2]).toHaveTextContent("A former member")
    expect(rows[3]).toHaveTextContent("found two more")
    expect(rows[4]).toHaveTextContent("Quantity edited")
  })

  it("says so when nothing has changed yet", async () => {
    api.logs.mockResolvedValue([])
    renderHistory()

    expect(await screen.findByText("This item's quantity has not changed yet.")).toBeInTheDocument()
  })

  it("offers a retry when the history cannot be loaded", async () => {
    api.logs.mockRejectedValue(new Error("boom"))
    renderHistory()

    expect(await screen.findByText("Could not load the quantity history.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /retry|try again/i })).toBeInTheDocument()
  })
})
