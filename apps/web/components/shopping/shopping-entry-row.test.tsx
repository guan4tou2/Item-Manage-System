import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import type { ShoppingEntry } from "@/lib/api/shopping"
import zhMessages from "@/messages/zh-TW.json"

import { ShoppingEntryRow } from "./shopping-entry-row"

const api = vi.hoisted(() => ({ change: vi.fn(), events: vi.fn() }))
vi.mock("@/lib/api/shopping", () => ({
  changeShopping: (...args: unknown[]) => api.change(...args),
  shoppingEvents: (...args: unknown[]) => api.events(...args),
  shoppingPrices: vi.fn().mockResolvedValue([]),
}))
vi.mock("@/lib/api/ai-drafts", () => ({ listDrafts: vi.fn().mockResolvedValue({ items: [] }) }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))
const toasts = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock("@/components/common/undo-toast", () => ({
  showUndoToast: (...args: unknown[]) => toasts.show(...args),
}))

function entry(overrides: Partial<ShoppingEntry> = {}): ShoppingEntry {
  return {
    id: "entry-1", item_id: "item-1", item_name: "鮮奶", unit: "瓶", status: "open", version: 3,
    requested_quantity: 2, received_quantity: 0, pending_quantity: null, pending_expiry_date: null,
    pending_price: null, pending_currency: null, scope_name: "測試家庭", household_id: "group-1",
    assignee_name: null, store: null, out_of_stock: false, unlisted: false, unit_changed: false,
    track_batches: false, can_read_price: false,
    available_actions: ["claim", "purchase", "defer", "out_of_stock", "store", "substitute", "cancel"],
    ...overrides,
  } as ShoppingEntry
}

function ui(value: ShoppingEntry, client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <ShoppingEntryRow entry={value} focused={false} showScope />
      </NextIntlClientProvider>
    </QueryClientProvider>
  )
}

function mount(value: ShoppingEntry) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const view = render(ui(value, client))
  return { update: (next: ShoppingEntry) => view.rerender(ui(next, client)) }
}

async function pick(item: string) {
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "「鮮奶」的其他操作" }))
  await user.click(await screen.findByRole("menuitem", { name: item }))
}

describe("ShoppingEntryRow", () => {
  beforeEach(() => {
    api.change.mockReset()
    api.events.mockReset()
    toasts.show.mockReset()
  })

  it("marks the whole remaining quantity as bought with one tap and offers undo", async () => {
    api.change.mockResolvedValue(entry({ status: "purchased", version: 4, pending_quantity: 2 }))
    mount(entry())

    fireEvent.click(screen.getByRole("button", { name: "已買「鮮奶」" }))

    await waitFor(() => expect(toasts.show).toHaveBeenCalledWith("已買「鮮奶」。", expect.objectContaining({ undoLabel: "復原" })))
    expect(api.change).toHaveBeenCalledWith("entry-1", expect.objectContaining({ action: "purchase", quantity: 2, version: 3 }), "token")
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("undoes a one-tap purchase and releases the claim it created", async () => {
    api.change
      .mockResolvedValueOnce(entry({ status: "purchased", version: 4, pending_quantity: 2 }))
      .mockResolvedValueOnce(entry({ status: "claimed", version: 5, available_actions: ["start", "purchase", "release"] }))
      .mockResolvedValueOnce(entry({ version: 6 }))
    mount(entry())
    fireEvent.click(screen.getByRole("button", { name: "已買「鮮奶」" }))
    await waitFor(() => expect(toasts.show).toHaveBeenCalled())

    await toasts.show.mock.calls[0]?.[1].onUndo()

    expect(api.change).toHaveBeenNthCalledWith(2, "entry-1", expect.objectContaining({ action: "undo_purchase", version: 4 }), "token")
    expect(api.change).toHaveBeenNthCalledWith(3, "entry-1", expect.objectContaining({ action: "release", version: 5 }), "token")
  })

  it("asks for the expiry date first when the stock item tracks batches", () => {
    mount(entry({ track_batches: true }))

    fireEvent.click(screen.getByRole("button", { name: "已買「鮮奶」" }))

    expect(screen.getByRole("dialog")).toHaveTextContent("批次效期（選填）")
    expect(api.change).not.toHaveBeenCalled()
  })

  it("receives a bought entry into stock with one tap and undoes it as a return", async () => {
    api.change.mockResolvedValue(entry({ status: "received", version: 5, received_quantity: 2, available_actions: [] }))
    api.events.mockResolvedValue([
      { id: "event-9", action: "receive", quantity: 2, returnable_quantity: 2, created_at: "2027-01-02T03:00:00Z" },
    ])
    mount(entry({ status: "purchased", version: 4, pending_quantity: 2, available_actions: ["receive", "undo_purchase"] }))

    fireEvent.click(screen.getByRole("button", { name: "入庫「鮮奶」" }))

    await waitFor(() => expect(toasts.show).toHaveBeenCalledWith("「鮮奶」已入庫2 瓶。", expect.anything()))
    expect(api.change).toHaveBeenCalledWith("entry-1", expect.objectContaining({ action: "receive", version: 4 }), "token")

    await toasts.show.mock.calls[0]?.[1].onUndo()

    expect(api.change).toHaveBeenLastCalledWith("entry-1", expect.objectContaining({
      action: "return", version: 5, quantity: 2, related_event_id: "event-9",
    }), "token")
  })

  it("tells the slower person who claimed the entry first (RO-08)", async () => {
    api.change.mockRejectedValue(new ApiError(409, { detail: "shopping_entry_changed" }))
    const view = mount(entry())

    await pick("認領")
    await waitFor(() => expect(screen.getByTestId("shopping-entry-notice")).toHaveTextContent("這一項剛被其他人更新，已顯示最新狀態。"))

    // 清單重新載入後，這一列換成對方認領的版本
    view.update(entry({ status: "claimed", version: 4, assignee_name: "小明", available_actions: ["release"] }))

    expect(screen.getByRole("alert")).toHaveTextContent("小明已先認領這一項。")
    expect(screen.queryByRole("button", { name: "已買「鮮奶」" })).toBeNull()
  })

  it("keeps the dialog and what was typed when someone else changed the entry", async () => {
    api.change.mockRejectedValueOnce(new ApiError(409, { detail: "shopping_entry_changed" }))
      .mockResolvedValueOnce(entry({ version: 5, store: "全聯" }))
    const view = mount(entry())
    await pick("變更商店")
    const store = await screen.findByLabelText("商店")
    fireEvent.change(store, { target: { value: "全聯" } })
    fireEvent.click(screen.getByRole("button", { name: "變更商店" }))

    await waitFor(() => expect(screen.getByTestId("shopping-dialog-conflict")).toHaveTextContent("這一項剛被其他人更新"))
    expect(screen.getByLabelText("商店")).toHaveValue("全聯")

    view.update(entry({ version: 4 }))
    fireEvent.click(screen.getByRole("button", { name: "變更商店" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(api.change).toHaveBeenLastCalledWith("entry-1", expect.objectContaining({ action: "store", store: "全聯", version: 4 }), "token")
  })

  it("shows only the activity log for a finished entry", () => {
    mount(entry({ status: "received", received_quantity: 2, available_actions: [] }))

    expect(screen.getByRole("button", { name: "「鮮奶」的活動紀錄" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /已買|入庫/ })).toBeNull()
    expect(screen.getByTestId("shopping-entry")).toHaveTextContent("測試家庭 · 已入庫")
  })
})
