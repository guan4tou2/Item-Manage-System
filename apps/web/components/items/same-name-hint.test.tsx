import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import zhMessages from "@/messages/zh-TW.json"

import { SameNameHint } from "./same-name-hint"

const list = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api/items", () => ({ listItems: (...args: unknown[]) => list(...args) }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))

const milk = { id: "a", name: "Milk 牛奶", quantity: 3, unit: "瓶", location: { path: "廚房／冰箱" } }

function mount(name: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <SameNameHint name={name} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("SameNameHint", () => {
  beforeEach(() => list.mockReset())

  it("names the stock and place of an item with the same name, ignoring case, width and spacing", async () => {
    list.mockResolvedValue({ items: [{ ...milk, id: "b", name: "牛奶糖" }, milk], total: 2 })
    mount("  ｍｉｌｋ  牛奶 ")
    expect(await screen.findByText("家裡已經有「Milk 牛奶」，現有3 瓶，放在廚房／冰箱。")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "查看現有的物品" })).toHaveAttribute("href", "/items/a")
  })

  it("links to a search when several items share the name", async () => {
    list.mockResolvedValue({ items: [milk, { ...milk, id: "b" }], total: 2 })
    mount("Milk 牛奶")
    expect(await screen.findByText("家裡已經有2件叫「Milk 牛奶」的物品。")).toBeInTheDocument()
    expect(screen.getByRole("link")).toHaveAttribute("href", `/items?q=${encodeURIComponent("Milk 牛奶")}`)
  })

  it("stays silent for partial matches, and asks nothing for an empty name", async () => {
    list.mockResolvedValue({ items: [{ ...milk, name: "牛奶糖" }], total: 1 })
    mount("牛奶")
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    list.mockClear()
    mount("   ")
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(list).not.toHaveBeenCalled()
  })
})
