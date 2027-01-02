import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import type { GroupSummary } from "@/lib/api/groups"
import zhMessages from "@/messages/zh-TW.json"

import { ShoppingQuickAdd } from "./shopping-quick-add"

const api = vi.hoisted(() => ({ add: vi.fn(), items: vi.fn() }))
vi.mock("@/lib/api/shopping", () => ({ addToShopping: (...args: unknown[]) => api.add(...args) }))
vi.mock("@/lib/api/items", () => ({ listItems: (...args: unknown[]) => api.items(...args) }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))

const FAMILY = { id: "group-1", name: "測試家庭", my_role: "owner" } as GroupSummary
const VIEW_ONLY = { id: "group-2", name: "鄰居", my_role: "viewer" } as GroupSummary

function mount(scope = "all", groups: GroupSummary[] = [FAMILY, VIEW_ONLY]) {
  const onAdded = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <ShoppingQuickAdd scope={scope} groups={groups} onAdded={onAdded} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  return onAdded
}

describe("ShoppingQuickAdd", () => {
  beforeEach(() => {
    api.add.mockReset()
    api.items.mockReset()
    api.items.mockResolvedValue({ items: [] })
    window.localStorage.clear()
  })

  it("adds a typed name to the family list by default and clears the field (RO-08)", async () => {
    api.add.mockResolvedValue({ id: "entry-1", item_id: null, item_name: "醬油" })
    const onAdded = mount()
    const name = screen.getByLabelText("要買什麼")

    expect(screen.getByLabelText("加到")).toHaveValue("group-1")
    expect(screen.queryByRole("option", { name: "鄰居" })).toBeNull()
    fireEvent.change(name, { target: { value: " 醬油 " } })
    fireEvent.change(screen.getByLabelText("數量"), { target: { value: "2" } })
    fireEvent.submit(screen.getByTestId("shopping-quick-add"))

    await waitFor(() => expect(onAdded).toHaveBeenCalled())
    expect(api.add).toHaveBeenCalledWith(expect.objectContaining({
      item_name: "醬油", item_id: undefined, household_id: "group-1", quantity: 2,
    }), "token")
    expect(name).toHaveValue("")
  })

  it("links to the stock item when a match is picked with the keyboard", async () => {
    api.items.mockResolvedValue({ items: [{ id: "item-7", name: "鮮奶", unit: "瓶", quantity: 1, household_id: null }] })
    api.add.mockResolvedValue({ id: "entry-2", item_id: "item-7", item_name: "鮮奶" })
    mount()
    const name = screen.getByLabelText("要買什麼")

    fireEvent.focus(name)
    fireEvent.change(name, { target: { value: "鮮" } })
    expect(await screen.findByRole("option", { name: /鮮奶/ })).toHaveTextContent("個人 · 庫存1 瓶")
    fireEvent.keyDown(name, { key: "ArrowDown" })
    fireEvent.submit(screen.getByTestId("shopping-quick-add"))

    await waitFor(() => expect(api.add).toHaveBeenCalledWith(expect.objectContaining({
      item_id: "item-7", item_name: undefined, household_id: undefined,
    }), "token"))
  })

  it("keeps the personal choice when there is no family, without a scope field", async () => {
    api.add.mockResolvedValue({ id: "entry-3", item_id: null, item_name: "燈泡" })
    mount("all", [])

    expect(screen.queryByLabelText("加到")).toBeNull()
    fireEvent.change(screen.getByLabelText("要買什麼"), { target: { value: "燈泡" } })
    fireEvent.submit(screen.getByTestId("shopping-quick-add"))

    await waitFor(() => expect(api.add).toHaveBeenCalledWith(expect.objectContaining({ item_name: "燈泡", household_id: undefined }), "token"))
  })

  it("asks for a name instead of sending an empty entry, and shows a failed add next to the field", async () => {
    api.add.mockRejectedValue(new ApiError(500, null))
    mount()

    fireEvent.submit(screen.getByTestId("shopping-quick-add"))
    expect(screen.getByRole("alert")).toHaveTextContent("先輸入要買的東西。")
    expect(api.add).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText("要買什麼"), { target: { value: "醬油" } })
    fireEvent.submit(screen.getByTestId("shopping-quick-add"))

    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(screen.getByLabelText("要買什麼")).toHaveValue("醬油")
  })
})
