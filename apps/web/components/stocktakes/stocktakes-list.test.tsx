import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import zhMessages from "@/messages/zh-TW.json"

import { StocktakesList } from "./stocktakes-list"

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), push: vi.fn() }))
vi.mock("@/lib/api/stocktakes", () => ({
  listStocktakes: (...args: unknown[]) => api.list(...args),
  createStocktake: (...args: unknown[]) => api.create(...args),
}))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token", useCurrentUser: () => ({ id: "me" }) }))
vi.mock("@/lib/auth/use-readonly", () => ({ useReadOnly: () => false }))
vi.mock("@/lib/hooks/use-groups", () => ({ useGroups: () => ({ data: [{ id: "group-1", name: "測試家庭", my_role: "owner" }] }) }))
vi.mock("@/lib/offline/runtime", () => ({ useOnline: () => true }))
vi.mock("@/lib/offline/stocktake", () => ({ listOfflineStocktakes: vi.fn().mockResolvedValue([]) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: api.push }) }))

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <StocktakesList />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("StocktakesList", () => {
  beforeEach(() => {
    api.list.mockReset()
    api.create.mockReset()
    api.push.mockReset()
  })

  it("starts a stocktake with one tap, named after today, and opens it", async () => {
    api.list.mockResolvedValue([])
    api.create.mockResolvedValue({ id: "st-9", name: "x", status: "open", started_at: "2027-01-02T01:00:00Z", item_count: 0, discrepancy_count: 0 })
    mount()

    expect(await screen.findByText("尚無盤點。")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "開始盤點" }))

    await waitFor(() => expect(api.push).toHaveBeenCalledWith("/stocktakes/st-9"))
    expect(api.create).toHaveBeenCalledWith({ name: expect.stringMatching(/^\d{4}\/\d{1,2}\/\d{1,2}盤點$/) }, "token")
  })

  it("starts a household stocktake under the typed name", async () => {
    api.list.mockResolvedValue([])
    api.create.mockResolvedValue({ id: "st-10", name: "年終", status: "open", started_at: "2027-01-02T01:00:00Z", item_count: 0, discrepancy_count: 0 })
    mount()

    fireEvent.change(screen.getByLabelText("盤點名稱"), { target: { value: " 年終 " } })
    fireEvent.change(screen.getByLabelText("盤點範圍"), { target: { value: "group-1" } })
    fireEvent.click(screen.getByRole("button", { name: "開始盤點" }))

    await waitFor(() => expect(api.create).toHaveBeenCalledWith({ name: "年終", household_id: "group-1" }, "token"))
  })

  it("links each stocktake to its own screen and marks only the open one", async () => {
    api.list.mockResolvedValue([
      { id: "st-1", name: "廚房季盤點", status: "open", started_at: "2027-01-01T15:11:00Z", completed_at: null, household_id: "group-1", item_count: 4, discrepancy_count: 2 },
      { id: "st-2", name: "年中盤點", status: "completed", started_at: "2026-06-30T01:00:00Z", completed_at: "2026-06-30T03:00:00Z", household_id: null, item_count: 29, discrepancy_count: 0 },
    ])
    mount()

    expect(await screen.findByRole("link", { name: /廚房季盤點/ })).toHaveAttribute("href", "/stocktakes/st-1")
    expect(screen.getByRole("link", { name: /廚房季盤點/ })).toHaveTextContent("測試家庭 · 開始於2027/1/1 23:11")
    expect(screen.getByRole("link", { name: /年中盤點/ })).toHaveTextContent("已完成 · 2026/6/30")
    expect(screen.getAllByText("進行中")).toHaveLength(1)
    expect(document.querySelectorAll("main")).toHaveLength(0)
  })
})
