import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import zhMessages from "@/messages/zh-TW.json"

import { StocktakeRun } from "./stocktake-run"

const api = vi.hoisted(() => ({
  detail: vi.fn(), scan: vi.fn(), complete: vi.fn(), cancel: vi.fn(), items: vi.fn(), item: vi.fn(),
  push: vi.fn(), replace: vi.fn(), params: new URLSearchParams(),
}))
vi.mock("@/lib/api/stocktakes", () => ({
  getStocktake: (...args: unknown[]) => api.detail(...args),
  scanStocktakeItem: (...args: unknown[]) => api.scan(...args),
  completeStocktake: (...args: unknown[]) => api.complete(...args),
  cancelStocktake: (...args: unknown[]) => api.cancel(...args),
  assignStocktakePartition: vi.fn(),
}))
vi.mock("@/lib/api/items", () => ({
  listItems: (...args: unknown[]) => api.items(...args),
  getItem: (...args: unknown[]) => api.item(...args),
}))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token", useCurrentUser: () => ({ id: "me" }) }))
vi.mock("@/lib/auth/use-readonly", () => ({ useReadOnly: () => false }))
vi.mock("@/lib/hooks/use-groups", () => ({
  useGroup: (id: string | null) => ({ data: id ? { name: "測試家庭", members: [{ user_id: "me", username: "我", role: "owner" }] } : undefined }),
}))
vi.mock("@/lib/offline/runtime", () => ({ useOnline: () => true }))
vi.mock("@/lib/offline/stocktake", () => ({ listOfflineStocktakes: vi.fn().mockResolvedValue([]) }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: api.push, replace: api.replace }),
  usePathname: () => "/stocktakes/st-1",
  useSearchParams: () => api.params,
}))

const ITEMS = [
  { id: "a", name: "玉米罐頭", quantity: 5, unit: "罐", barcode: "4710000000011", owner_id: "me", household_id: null, updated_at: "2027-01-01T00:00:00Z", location: { id: 1, name: "櫥櫃", path: "廚房／櫥櫃" } },
  { id: "b", name: "鮮奶", quantity: 2, unit: "瓶", barcode: null, owner_id: "me", household_id: null, updated_at: "2027-01-01T00:00:00Z", location: { id: 2, name: "冰箱", path: "廚房／冰箱" } },
  { id: "c", name: "電池", quantity: 12, unit: "顆", barcode: null, owner_id: "me", household_id: null, updated_at: "2027-01-01T00:00:00Z", location: null },
]

function detail(overrides: Record<string, unknown> = {}) {
  return {
    id: "st-1", name: "廚房盤點", status: "open", started_at: "2027-01-02T01:00:00Z", completed_at: null,
    household_id: null, can_manage: true, item_count: 1, discrepancy_count: 1, partitions: [],
    items: [{ id: 1, item_id: "c", expected_quantity: 12, actual_quantity: 10, note: null, scanned_at: "2027-01-02T01:05:00Z" }],
    ...overrides,
  }
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <StocktakeRun id="st-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

const row = (name: string) => screen.getAllByTestId("stocktake-row").find((element) => within(element).queryByText(name))!

describe("StocktakeRun", () => {
  beforeEach(() => {
    for (const mock of [api.detail, api.scan, api.complete, api.cancel, api.items, api.item, api.push, api.replace]) mock.mockReset()
    api.params = new URLSearchParams()
    api.detail.mockResolvedValue(detail())
    api.items.mockResolvedValue({ items: ITEMS, total: 3 })
  })

  it("lists what is left by location with the progress on top, starting right under the heading (RO-09)", async () => {
    mount()

    expect(await screen.findByText("玉米罐頭")).toBeInTheDocument()
    expect(screen.getByTestId("stocktake-progress")).toHaveTextContent("已盤1／3")
    expect(screen.getByTestId("stocktake-progress")).toHaveTextContent("差異1")
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1")
    expect(screen.getByRole("heading", { name: /廚房／櫥櫃/ })).toBeInTheDocument()
    expect(screen.getByLabelText("「玉米罐頭」的實際數量")).toHaveValue(5)
    expect(screen.queryByText("電池")).toBeNull()
  })

  it("records a matching count with one tap", async () => {
    const counted = { id: 2, item_id: "a", expected_quantity: 5, actual_quantity: 5, note: null, scanned_at: "2027-01-02T01:06:00Z" }
    api.scan.mockResolvedValue(counted)
    api.detail.mockResolvedValueOnce(detail()).mockResolvedValue(detail({ items: [...detail().items, counted] }))
    mount()

    fireEvent.click(await screen.findByRole("button", { name: "「玉米罐頭」與帳面相同" }))

    await waitFor(() => expect(screen.getByTestId("stocktake-progress")).toHaveTextContent("已盤2／3"))
    expect(api.scan).toHaveBeenCalledWith("st-1", { item_id: "a", actual_quantity: 5, note: null }, "token")
    expect(screen.queryByText("玉米罐頭")).toBeNull()
  })

  it("records a different number typed into the row, with an optional reason", async () => {
    api.scan.mockResolvedValue({ id: 3, item_id: "b", expected_quantity: 2, actual_quantity: 1, note: "過期丟掉", scanned_at: "2027-01-02T01:07:00Z" })
    mount()
    const quantity = await screen.findByLabelText("「鮮奶」的實際數量")

    fireEvent.change(quantity, { target: { value: "1" } })
    fireEvent.change(screen.getByLabelText("「鮮奶」的備註"), { target: { value: "過期丟掉" } })
    fireEvent.click(screen.getByRole("button", { name: "記錄「鮮奶」的數量" }))

    await waitFor(() => expect(api.scan).toHaveBeenCalledWith("st-1", { item_id: "b", actual_quantity: 1, note: "過期丟掉" }, "token"))
  })

  it("jumps to the quantity field when a scanned barcode matches one item", async () => {
    mount()
    await screen.findByText("玉米罐頭")
    const search = screen.getByLabelText("搜尋名稱或條碼")

    fireEvent.change(search, { target: { value: "4710000000011" } })
    fireEvent.submit(search.closest("form")!)

    expect(screen.getByLabelText("「玉米罐頭」的實際數量")).toHaveFocus()
    expect(screen.queryByText("鮮奶")).toBeNull()
  })

  it("explains a household count that someone else changed, next to the row", async () => {
    api.detail.mockResolvedValue(detail({ household_id: "group-1", items: [] }))
    api.items.mockResolvedValue({ items: ITEMS.map((item) => ({ ...item, household_id: "group-1" })), total: 3 })
    api.scan.mockRejectedValue(new ApiError(409, { detail: "stocktake_count_conflict" }))
    mount()

    fireEvent.click(await screen.findByRole("button", { name: "「鮮奶」與帳面相同" }))

    expect(await within(row("鮮奶")).findByRole("alert")).toHaveTextContent("這件物品的庫存或盤點紀錄剛被更新")
    expect(api.scan).toHaveBeenCalledWith("st-1", expect.objectContaining({ item_id: "b", expected_quantity: 2, base_scanned_at: null }), "token")
  })

  it("lists the differences and what is still uncounted before finishing", async () => {
    api.complete.mockResolvedValue(detail({ status: "completed" }))
    mount()
    await screen.findByText("玉米罐頭")

    fireEvent.click(screen.getByRole("button", { name: "完成盤點" }))
    const dialog = await screen.findByRole("alertdialog")

    expect(dialog).toHaveTextContent("符合0 · 短少1 · 超收0 · 總差異-2")
    expect(dialog).toHaveTextContent("還有2件沒盤，它們的數量不會變動。")
    expect(within(dialog).getByTestId("stocktake-diff-list")).toHaveTextContent("電池12 → 10-2")
    fireEvent.click(within(dialog).getByRole("button", { name: "仍要完成" }))

    await waitFor(() => expect(api.complete).toHaveBeenCalledWith("st-1", "token"))
  })

  it("shows a finished stocktake read-only, without finish or cancel (RO-09)", async () => {
    api.detail.mockResolvedValue(detail({ status: "completed", completed_at: "2027-01-02T02:00:00Z" }))
    mount()

    expect(await screen.findByText("電池")).toBeInTheDocument()
    expect(screen.getByText(/已完成/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "完成盤點" })).toBeNull()
    expect(screen.queryByRole("button", { name: "取消盤點" })).toBeNull()
    expect(screen.queryByRole("button", { name: /重盤/ })).toBeNull()
    expect(screen.queryByRole("progressbar")).toBeNull()
  })

  it("asks before cancelling and goes back to the list", async () => {
    api.cancel.mockResolvedValue(detail({ status: "cancelled" }))
    mount()
    await screen.findByText("玉米罐頭")

    fireEvent.click(screen.getByRole("button", { name: "取消盤點" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("已記錄的1筆數量會作廢")
    expect(api.cancel).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "取消盤點" }))

    await waitFor(() => expect(api.push).toHaveBeenCalledWith("/stocktakes"))
  })

  it("never shows a raw id for an item that has since been deleted", async () => {
    api.params = new URLSearchParams("show=counted")
    api.detail.mockResolvedValue(detail({
      items: [{ id: 9, item_id: "3f2b6c1e-0000-4000-8000-000000000000", expected_quantity: 1, actual_quantity: 1, note: null, scanned_at: "2027-01-02T01:05:00Z" }],
    }))
    api.item.mockRejectedValue(new ApiError(404, { detail: "item_not_found" }))
    mount()

    expect(await screen.findByText("已刪除的物品")).toBeInTheDocument()
    expect(screen.queryByText(/3f2b6c1e/)).toBeNull()
  })
})
