import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor } from "@testing-library/react"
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
const undoToast = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock("@/components/common/undo-toast", () => ({ showUndoToast: undoToast.show }))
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
  // 復原在 toast 上，不在按鈕列插入新按鈕
  expect(undoToast.show).toHaveBeenCalledWith("Stock updated to 1.", expect.objectContaining({ undoLabel: "Undo" }))
  await act(async () => { await undoToast.show.mock.calls[0]![1].onUndo() })
  expect(await screen.findByText("Action undone. Stock is 2.")).toBeInTheDocument()
  expect(api.undoAdjustment).toHaveBeenCalledWith(item.id, "movement-id", "token")
})

it("still undoes when pressed while the page is refreshing", async () => {
  vi.mocked(api.adjustInventory).mockResolvedValue({ id: "movement-id", quantity: 3, delta: 1 })
  vi.mocked(api.undoAdjustment).mockResolvedValue({ id: "undo-id", quantity: 2, delta: -1 })
  let refreshed = () => {}
  const refresh = vi.spyOn(QueryClient.prototype, "invalidateQueries")
    .mockReturnValue(new Promise<void>((resolve) => { refreshed = resolve }))
  renderActions()

  await userEvent.click(screen.getByRole("button", { name: "Add 1" }))
  await waitFor(() => expect(undoToast.show).toHaveBeenCalled())
  const undone = undoToast.show.mock.calls[0]![1].onUndo()
  expect(api.undoAdjustment).not.toHaveBeenCalled()
  refresh.mockRestore()
  await act(async () => { refreshed(); await undone })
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

// RO-15：最後一點用掉只要一下，不必打開調整表單輸入剩餘數量
it("uses up everything in one tap", async () => {
  vi.mocked(api.adjustInventory).mockResolvedValue({ id: "movement-1", quantity: 0 } as never)
  renderActions()

  await userEvent.click(screen.getByRole("button", { name: "Use all" }))

  await waitFor(() => expect(api.adjustInventory).toHaveBeenCalledWith(
    "item-id",
    expect.objectContaining({ reason: "use", amount: 2, measure: "unit" }),
    expect.anything(),
  ))
})

it("does not offer Use all when one tap of Use 1 already empties the item", () => {
  renderActions({ item: { ...item, quantity: 1 } })

  expect(screen.queryByRole("button", { name: "Use all" })).not.toBeInTheDocument()
})

it("makes restock the primary action once the item has run out", () => {
  renderActions({ item: { ...item, quantity: 0 } })

  expect(screen.getByRole("button", { name: "Use 1" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Add 1" })).toBeEnabled()
  expect(screen.getByRole("button", { name: "Add 1" }).className).toContain("bg-primary")
  expect(screen.getByRole("button", { name: "Use 1" }).className).not.toContain("bg-primary")
})
