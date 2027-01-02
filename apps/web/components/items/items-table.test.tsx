import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, it, vi } from "vitest"

import type { ItemRead } from "@/lib/api/items"
import enMessages from "@/messages/en.json"
import { taipeiTodayIso } from "./expiry-badge"
import { ItemsTable } from "./items-table"

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

const viewport = vi.hoisted(() => ({ mobile: false }))
vi.mock("@/lib/hooks/use-is-mobile", () => ({
  useIsMobile: () => viewport.mobile,
}))

vi.mock("@/lib/api/batches", () => ({
  listBatches: vi.fn(),
}))

import * as batchApi from "@/lib/api/batches"
import { itemFixture, locationFixture } from "@/lib/api/fixtures"

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
)

const BatchProvider = ({ children }: { children: React.ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  )
}

function iso(offsetDays: number): string {
  const base = Date.parse(`${taipeiTodayIso()}T00:00:00Z`)
  return new Date(base + offsetDays * 86_400_000).toISOString().slice(0, 10)
}

const items: ItemRead[] = [
  itemFixture({
    id: "item-1",
    name: "Router",
    location: locationFixture({
      id: 2,
      parent_id: 1,
      name: "Kitchen",
      kind: "room",
      path: "1F / Kitchen",
    }),
    tags: [{ id: 1, name: "network" }],
  }),
  itemFixture({ id: "item-2", name: "Switch", quantity: 2 }),
]

describe("ItemsTable", () => {
  it("selects a single item", () => {
    const onSelectionChange = vi.fn()
    render(
      <ItemsTable items={items} selectedIds={[]} onSelectionChange={onSelectionChange} />,
      { wrapper: Provider },
    )

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Router" }))

    expect(onSelectionChange).toHaveBeenCalledWith(["item-1"])
  })

  it("selects and clears all selectable rows", () => {
    const onSelectionChange = vi.fn()
    const { rerender } = render(
      <ItemsTable items={items} selectedIds={[]} onSelectionChange={onSelectionChange} />,
      { wrapper: Provider },
    )

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all items" }))
    expect(onSelectionChange).toHaveBeenCalledWith(["item-1", "item-2"])

    rerender(
      <Provider>
        <ItemsTable
          items={items}
          selectedIds={["item-1", "item-2"]}
          onSelectionChange={onSelectionChange}
        />
      </Provider>,
    )
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all items" }))
    expect(onSelectionChange).toHaveBeenLastCalledWith([])
  })

  it("does not select disabled rows from the header checkbox", () => {
    const onSelectionChange = vi.fn()
    render(
      <ItemsTable
        items={items}
        selectedIds={[]}
        onSelectionChange={onSelectionChange}
        getRowDisabled={(item) => item.id === "item-2"}
      />,
      { wrapper: Provider },
    )

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all items" }))

    expect(screen.getByRole("checkbox", { name: "Select Switch" })).toBeDisabled()
    expect(onSelectionChange).toHaveBeenCalledWith(["item-1"])
  })

  it("renders a real table with column headers on desktop", () => {
    render(<ItemsTable items={items} />, { wrapper: Provider })

    expect(screen.getByRole("table")).toBeInTheDocument()
    for (const name of ["Name", "Category", "Location", "Qty", "Tags"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument()
    }
    expect(screen.queryByTestId("items-rows")).not.toBeInTheDocument()
  })

  it("sorts by name from the column header", () => {
    const onSortChange = vi.fn()
    const view = render(<ItemsTable items={items} onSortChange={onSortChange} />, { wrapper: Provider })

    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute("aria-sort", "none")
    fireEvent.click(screen.getByRole("button", { name: /Sort by name/ }))
    expect(onSortChange).toHaveBeenCalledWith("name_asc")

    view.rerender(<ItemsTable items={items} sort="name_asc" onSortChange={onSortChange} />)
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute("aria-sort", "ascending")
    fireEvent.click(screen.getByRole("button", { name: /Sorted by name/ }))
    expect(onSortChange).toHaveBeenLastCalledWith(undefined)
  })

  // RO-13：借出狀態讀物品上的欄位，桌面與手機都看得到
  it("marks items that are on loan, and overdue ones in the warning colour", () => {
    const lent = [
      itemFixture({ id: "item-3", name: "Drill", loans_active: 1, loan_due: "2020-01-01", loan_overdue: true }),
      itemFixture({ id: "item-4", name: "Ladder", loans_active: 1, loan_due: "2999-01-01" }),
      itemFixture({ id: "item-5", name: "Hammer" }),
    ]
    const { unmount } = render(<ItemsTable items={lent} />, { wrapper: Provider })
    const rows = screen.getAllByRole("row")
    expect(within(rows[1]!).getByTestId("loan-overdue")).toHaveTextContent("Loan overdue")
    expect(within(rows[2]!).getByTestId("loan-active")).toHaveTextContent("On loan")
    expect(within(rows[3]!).queryByTestId("loan-active")).not.toBeInTheDocument()
    unmount()

    viewport.mobile = true
    try {
      render(<ItemsTable items={lent} />, { wrapper: Provider })
      expect(screen.getByTestId("loan-overdue")).toBeInTheDocument()
      expect(screen.getByTestId("loan-active")).toBeInTheDocument()
    } finally {
      viewport.mobile = false
    }
  })

  it("renders list rows instead of a squeezed table on a phone", () => {
    viewport.mobile = true
    try {
      const onAdjust = vi.fn()
      render(
        <ItemsTable items={items} selectedIds={[]} onSelectionChange={vi.fn()} onAdjust={onAdjust} canAdjust={() => true} />,
        { wrapper: Provider },
      )

      expect(screen.queryByRole("table")).not.toBeInTheDocument()
      expect(screen.getByTestId("items-rows")).toBeInTheDocument()
      expect(screen.getByRole("link", { name: /Router/ })).toHaveAttribute("href", "/items/item-1")
      // 未進入選取模式時不顯示勾選框，取用／補貨各一個按鈕
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Restock 1: Router" }))
      expect(onAdjust).toHaveBeenCalledWith(expect.objectContaining({ id: "item-1" }), "restock")
    } finally {
      viewport.mobile = false
    }
  })

  it("swaps the quick actions for checkboxes while selecting on a phone", () => {
    viewport.mobile = true
    try {
      const onSelectionChange = vi.fn()
      render(
        <ItemsTable items={items} selectedIds={[]} onSelectionChange={onSelectionChange} onAdjust={vi.fn()} canAdjust={() => true} selecting />,
        { wrapper: Provider },
      )

      expect(screen.queryByRole("button", { name: "Use 1: Router" })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("checkbox", { name: "Select Router" }))
      expect(onSelectionChange).toHaveBeenCalledWith(["item-1"])
    } finally {
      viewport.mobile = false
    }
  })

  it("shows a single soonest-expiry badge on tracked rows only", () => {
    render(
      <ItemsTable
        items={[
          { ...items[0]!, id: "item-3", name: "Milk", track_batches: true, soonest_expiry: iso(-3) },
          { ...items[1]!, id: "item-4", name: "Coffee", track_batches: true, soonest_expiry: iso(30) },
        ]}
      />,
      { wrapper: Provider },
    )

    const badges = screen.getAllByText("Expired 3d")
    expect(badges).toHaveLength(1)
    expect(badges[0]).toHaveAttribute("data-status", "expired")
    expect(screen.queryByText(iso(30))).not.toBeInTheDocument()
  })

  it("leaves untracked rows unchanged even with a stale expiry", () => {
    render(<ItemsTable items={[{ ...items[0]!, track_batches: false, soonest_expiry: iso(-1) }]} />, {
      wrapper: Provider,
    })

    expect(screen.queryByText("Expired 1d")).not.toBeInTheDocument()
  })

  it("offers take one, restock one and batch expansion in expiry mode", async () => {
    const onAdjust = vi.fn()
    vi.mocked(batchApi.listBatches).mockResolvedValue([
      {
        id: "batch-1",
        quantity: 2,
        expiry_date: iso(5),
        note: null,
        is_depleted: false,
      } as never,
    ])

    render(
      <ItemsTable
        items={[
          { ...items[0]!, track_batches: true, soonest_expiry: iso(2), quantity: 4 },
          { ...items[1]!, id: "item-5", name: "Empty", track_batches: true, quantity: 0, soonest_expiry: null },
        ]}
        expiryMode
        onAdjust={onAdjust}
        canAdjust={() => true}
      />,
      { wrapper: BatchProvider },
    )

    fireEvent.click(screen.getByRole("button", { name: "Use 1: Router" }))
    expect(onAdjust).toHaveBeenCalledWith(expect.objectContaining({ id: "item-1" }), "use")
    expect(screen.getByRole("button", { name: "Use 1: Empty" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Restock 1: Empty" })).toBeEnabled()
    expect(screen.getByText("2d left")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Show batches of Router" }))

    expect(await screen.findByText("5d left")).toBeInTheDocument()
    expect(screen.getByText("2 left")).toBeInTheDocument()
  })

  it("renders the location path (middle-truncated with a full title)", () => {
    const deep = [
      {
        ...items[0]!,
        location: { ...items[0]!.location!, path: "1F / 廚房 / 上櫃 / 抽屜" },
      },
    ]
    render(<ItemsTable items={deep} />, { wrapper: Provider })

    const cell = screen.getAllByTestId("items-table-location-cell")[0]!
    expect(cell).toHaveTextContent("1F / … / 抽屜")
    expect(cell.querySelector("span")).toHaveAttribute("title", "1F / 廚房 / 上櫃 / 抽屜")
  })

})
