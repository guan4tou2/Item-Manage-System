import { render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, it } from "vitest"

import enMessages from "@/messages/en.json"

import { LowStockCard } from "./low-stock-card"

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>{children}</NextIntlClientProvider>
)

describe("LowStockCard", () => {
  it("omits the restock link when low stock is empty", () => {
    render(<LowStockCard items={[]} />, { wrapper: Provider })
    expect(screen.queryByRole("link", { name: "Review restock" })).not.toBeInTheDocument()
  })

  it("opens the shopping suggestions for current low stock", () => {
    render(<LowStockCard items={[
      { item_id: "item-1", name: "Batteries", quantity: 1, min_quantity: 5, deficit: 4 },
    ]} />, { wrapper: Provider })
    expect(screen.getByRole("link", { name: "Review restock" })).toHaveAttribute("href", "/shopping")
  })
})
