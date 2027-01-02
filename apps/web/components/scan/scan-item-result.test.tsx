import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import { useAuthStore } from "@/lib/auth/auth-store"
import zhMessages from "@/messages/zh-TW.json"

import { ScanItemResult } from "./scan-item-result"

const api = vi.hoisted(() => ({ adjust: vi.fn(), undo: vi.fn(), item: vi.fn() }))
vi.mock("@/lib/api/inventory", () => ({
  adjustInventory: (...args: unknown[]) => api.adjust(...args),
  undoAdjustment: (...args: unknown[]) => api.undo(...args),
}))
vi.mock("@/lib/hooks/use-items", () => ({
  useItem: (id: string) => api.item(id),
  invalidateItemWorkflowSurfaces: vi.fn(),
}))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))
const toasts = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock("@/components/common/undo-toast", () => ({
  showUndoToast: (...args: unknown[]) => toasts.show(...args),
}))

const ITEM = {
  id: "item-1",
  name: "玉米罐頭",
  unit: "罐",
  quantity: 5,
  location: { id: 1, name: "櫥櫃", path: "廚房／櫥櫃" },
}

function mount(onRecorded = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <ScanItemResult id="item-1" onRecorded={onRecorded} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  return onRecorded
}

describe("ScanItemResult", () => {
  beforeEach(() => {
    api.adjust.mockReset()
    api.undo.mockReset()
    api.item.mockReset()
    api.item.mockReturnValue({ data: ITEM, isError: false, isFetching: false, refetch: vi.fn() })
    toasts.show.mockReset()
    useAuthStore.setState({ user: null })
  })

  it("shows name, location and stock, and takes one with a single tap", async () => {
    api.adjust.mockResolvedValue({ id: "move-1", quantity: 4, delta: -1 })
    const onRecorded = mount()

    expect(screen.getByRole("heading", { name: "玉米罐頭" })).toBeInTheDocument()
    expect(screen.getByText("廚房／櫥櫃")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "取用" }))

    await waitFor(() => expect(onRecorded).toHaveBeenCalledTimes(1))
    expect(api.adjust).toHaveBeenCalledWith(
      "item-1",
      expect.objectContaining({ reason: "use", amount: 1, measure: "unit" }),
      "token",
    )
    expect(screen.getByRole("status")).toHaveTextContent("已取用1，現有4 罐")
  })

  it("restocks whole packs, and only offers packs for items that come in packs", async () => {
    api.item.mockReturnValue({ data: { ...ITEM, pack_size: 6 }, isError: false, isFetching: false, refetch: vi.fn() })
    api.adjust.mockResolvedValue({ id: "move-1", quantity: 17, delta: 12 })
    mount()
    fireEvent.click(screen.getByRole("checkbox", { name: "以包計算（每包6）" }))
    fireEvent.change(screen.getByLabelText("數量"), { target: { value: "2" } })
    fireEvent.click(screen.getByRole("button", { name: "補貨" }))
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("已補貨12，現有17 罐"))
    expect(api.adjust.mock.calls[0]?.[1]).toMatchObject({ reason: "restock", amount: 2, measure: "pack" })
  })

  it("has no pack option for single items", () => {
    mount()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
  })

  it("offers undo after a restock and reports the restored quantity", async () => {
    api.adjust.mockResolvedValue({ id: "move-2", quantity: 8, delta: 3 })
    api.undo.mockResolvedValue({ id: "move-3", quantity: 5, delta: -3 })
    mount()

    fireEvent.change(screen.getByLabelText("數量"), { target: { value: "3" } })
    fireEvent.click(screen.getByRole("button", { name: "補貨" }))

    await waitFor(() => expect(toasts.show).toHaveBeenCalledTimes(1))
    expect(api.adjust.mock.calls[0]?.[1]).toMatchObject({ reason: "restock", amount: 3 })
    const [, options] = toasts.show.mock.calls[0] as [string, { undoLabel: string; onUndo: () => Promise<void> }]
    expect(options.undoLabel).toBe("復原")

    await options.onUndo()

    expect(api.undo).toHaveBeenCalledWith("item-1", "move-2", "token")
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("已復原，現有5 罐"))
  })

  it("explains a failed take in place and keeps the amount", async () => {
    api.adjust.mockRejectedValue(new ApiError(409, { detail: "insufficient_quantity" }))
    const onRecorded = mount()

    fireEvent.change(screen.getByLabelText("數量"), { target: { value: "99" } })
    fireEvent.click(screen.getByRole("button", { name: "取用" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("數量不足")
    expect(screen.getByLabelText("數量")).toHaveValue(99)
    expect(onRecorded).not.toHaveBeenCalled()
  })

  it("rejects an amount below one before calling the server", () => {
    mount()

    fireEvent.change(screen.getByLabelText("數量"), { target: { value: "0" } })

    expect(screen.getByRole("button", { name: "取用" })).toBeDisabled()
    expect(screen.getByText("請輸入1以上的整數。")).toBeInTheDocument()
  })

  it("hides take and restock from read-only viewers but keeps the stock visible", () => {
    useAuthStore.setState({ user: { is_read_only: true } as never })
    mount()

    expect(screen.getByRole("heading", { name: "玉米罐頭" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "取用" })).toBeNull()
    expect(screen.getByRole("link", { name: "查看物品" })).toHaveAttribute("href", "/items/item-1")
  })

  it("says the item is gone when the label points to a deleted item", () => {
    api.item.mockReturnValue({
      data: undefined,
      isError: true,
      error: new ApiError(404, { detail: "not found" }),
      isFetching: false,
      refetch: vi.fn(),
    })
    mount()

    expect(screen.getByRole("alert")).toHaveTextContent("找不到這件物品，可能已刪除。")
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull()
  })
})
