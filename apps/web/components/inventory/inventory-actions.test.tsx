import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, expect, it, vi } from "vitest"

import { NetworkError } from "@/lib/api/client"
import * as api from "@/lib/api/inventory"
import en from "@/messages/en.json"
import { InventoryActions } from "./inventory-actions"

vi.mock("@/lib/api/inventory", () => ({
  adjustInventory: vi.fn(), undoAdjustment: vi.fn(), getStockLocations: vi.fn(), relocateStock: vi.fn(),
}))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))
vi.mock("@/lib/offline/runtime", () => ({ useOnline: () => true }))

const item = { id: "item-id", name: "Milk", quantity: 2, unit: "bottle", pack_size: 6, target_quantity: 12 }

function renderActions(overrides: Partial<React.ComponentProps<typeof InventoryActions>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" timeZone="Asia/Taipei" messages={en}>
        <InventoryActions item={item} {...overrides} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => vi.resetAllMocks())

it("retries a lost response with the same request ID and undoes the adjustment", async () => {
  const user = userEvent.setup()
  vi.mocked(api.adjustInventory)
    .mockRejectedValueOnce(new NetworkError("connection closed"))
    .mockResolvedValueOnce({ id: "movement-id", quantity: 1, delta: -1 })
  vi.mocked(api.undoAdjustment).mockResolvedValue({ id: "undo-id", quantity: 2, delta: 1 })
  renderActions()

  await user.click(screen.getByRole("button", { name: "Use 1" }))
  const retry = await screen.findByRole("button", { name: "Retry" })
  expect(screen.getByRole("button", { name: "Use 1" })).toBeDisabled()
  await user.click(retry)
  expect(await screen.findByText("Stock updated to 1.")).toBeInTheDocument()
  const requests = vi.mocked(api.adjustInventory).mock.calls
  expect(requests).toHaveLength(2)
  expect(requests[0]).toEqual(requests[1])
  await user.click(screen.getByRole("button", { name: "Undo last action" }))
  expect(await screen.findByText("Action undone. Stock is 2.")).toBeInTheDocument()
  expect(api.undoAdjustment).toHaveBeenCalledWith(item.id, "movement-id", "token")
})

it("shows multi-location stock to a read-only household viewer", async () => {
  vi.mocked(api.getStockLocations).mockResolvedValue({
    total: 5, unit: "bottle", current_location_id: 1, can_relocate: false,
    positions: [
      { location_id: 1, location_name: "Kitchen", quantity: 2, item_ids: [item.id] },
      { location_id: 2, location_name: "Pantry", quantity: 3, item_ids: ["other-item"] },
    ],
  })
  renderActions({ disabled: true, item: { ...item, barcode: "12345" } })
  expect(await screen.findByRole("link", { name: "Pantry" })).toHaveAttribute("href", "/items/other-item")
  expect(screen.getByText("5 across locations (bottle)")).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByRole("button", { name: "Use 1" })).not.toBeInTheDocument())
})
