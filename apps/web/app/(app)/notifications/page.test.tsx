import { act, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { NotificationListResponse, NotificationRead } from "@/lib/api/notifications"
import enMessages from "@/messages/en.json"

import NotificationsPage from "./page"

const mocks = vi.hoisted(() => ({
  deleteMutate: vi.fn(),
  markAllMutate: vi.fn(),
  markReadMutate: vi.fn(),
  filter: null as string | null,
  query: {} as Record<string, unknown>,
  undo: undefined as undefined | (() => void),
  notifications: {
    items: [] as NotificationRead[],
    total: 0,
    unread_count: 0,
  } as NotificationListResponse,
}))

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: () => mocks.filter }),
}))

vi.mock("@/lib/hooks/use-notifications", () => ({
  useNotifications: () => ({ data: mocks.notifications, refetch: vi.fn(), ...mocks.query }),
  useMarkNotificationRead: () => ({
    isPending: false,
    mutate: mocks.markReadMutate,
  }),
  useMarkAllNotificationsRead: () => ({
    isPending: false,
    mutate: mocks.markAllMutate,
  }),
  useDeleteNotification: () => ({
    mutate: mocks.deleteMutate,
  }),
}))

const items = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock("@/lib/api/items", () => ({ listItems: (...args: unknown[]) => items.list(...args) }))
/** 目前存在的物品；`total` 大於列出的數量時代表還有下一頁。 */
const inventory = (rows: unknown[], total = rows.length) => items.list.mockResolvedValue({ items: rows, total })
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))

vi.mock("sonner", () => ({
  toast: Object.assign(
    (_message: string, options: { action: { onClick: () => void } }) => {
      mocks.undo = options.action.onClick
    },
    { error: vi.fn(), success: vi.fn() },
  ),
}))

const ITEM = "2d34dfdc-0fe8-4af5-949a-55305f1d04e8"
const lowStockRow: NotificationRead = {
  id: "id-1",
  user_id: "u1",
  type: "low_stock",
  title: "「牙膏」庫存不足",
  body: "目前數量：1，提醒閾值：2",
  link: "/items/2d34dfdc-0fe8-4af5-949a-55305f1d04e8",
  read_at: null,
  created_at: new Date().toISOString(),
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <NotificationsPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("NotificationsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    mocks.filter = null
    mocks.query = {}
    mocks.undo = undefined
    items.list.mockReset()
    items.list.mockReturnValue(new Promise(() => {}))
    mocks.notifications = { items: [lowStockRow], total: 1, unread_count: 1 }
  })

  it("marks an unread notification read when it is opened", () => {
    renderPage()
    const link = screen.getByRole("link", { name: /牙膏/ })
    expect(link).toHaveAttribute("href", "/items/2d34dfdc-0fe8-4af5-949a-55305f1d04e8")
    fireEvent.click(link)
    expect(mocks.markReadMutate).toHaveBeenCalledWith("id-1")
  })

  it("opens already-read notifications without marking read again", () => {
    mocks.notifications = {
      items: [{ ...lowStockRow, read_at: new Date().toISOString() }],
      total: 1,
      unread_count: 0,
    }
    renderPage()
    fireEvent.click(screen.getByRole("link", { name: /牙膏/ }))
    expect(mocks.markReadMutate).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Mark all read" })).not.toBeInTheDocument()
  })

  it("links a low-stock notification to the matching shopping suggestion", () => {
    renderPage()
    expect(screen.getByRole("link", { name: "Review restock" }))
      .toHaveAttribute("href", "/shopping?item=2d34dfdc-0fe8-4af5-949a-55305f1d04e8")
  })

  it("says so when the item has been restocked since, and drops the restock link", async () => {
    inventory([{ id: ITEM, quantity: 11, min_quantity: 2, unit: "tubes" }])
    renderPage()
    expect(await screen.findByTestId("stale-notice")).toHaveTextContent("Restocked. Now 11 tubes")
    expect(screen.queryByRole("link", { name: "Review restock" })).not.toBeInTheDocument()
  })

  it("keeps the restock link while the item is still at or below its minimum", async () => {
    inventory([{ id: ITEM, quantity: 2, min_quantity: 2, unit: "" }])
    renderPage()
    await act(async () => {})
    expect(screen.queryByTestId("stale-notice")).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Review restock" })).toBeInTheDocument()
  })

  it("does not link to an item that no longer exists", async () => {
    inventory([{ id: "other", quantity: 1, min_quantity: null, unit: "" }])
    renderPage()
    expect(await screen.findByTestId("stale-notice")).toHaveTextContent("This item was deleted")
    expect(screen.queryByRole("link", { name: /牙膏/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /^Unread/ }))
    expect(mocks.markReadMutate).toHaveBeenCalledWith("id-1")
  })

  it("calls an item deleted only after the whole inventory was read, without asking for it by id", async () => {
    items.list
      .mockResolvedValueOnce({ items: [{ id: "other", quantity: 1, min_quantity: null, unit: "" }], total: 101 })
      .mockResolvedValueOnce({ items: [{ id: ITEM, quantity: 1, min_quantity: 2, unit: "" }], total: 101 })
    renderPage()
    await act(async () => {})
    expect(items.list).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId("stale-notice")).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: /牙膏/ })).toBeInTheDocument()
  })

  it("leaves notices unmarked when the inventory cannot be read", async () => {
    items.list.mockRejectedValue(new Error("down"))
    renderPage()
    await act(async () => {})
    expect(screen.queryByTestId("stale-notice")).not.toBeInTheDocument()
  })

  it("hides a deleted notification at once and deletes it only after the undo window", () => {
    vi.useFakeTimers()
    renderPage()
    fireEvent.click(screen.getByRole("button", { name: /^Delete/ }))
    expect(screen.queryByRole("link", { name: /牙膏/ })).not.toBeInTheDocument()
    expect(mocks.deleteMutate).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(8000))
    expect(mocks.deleteMutate).toHaveBeenCalledWith("id-1", expect.anything())
  })

  it("brings the notification back on undo and never calls the API", () => {
    vi.useFakeTimers()
    renderPage()
    fireEvent.click(screen.getByRole("button", { name: /^Delete/ }))
    act(() => mocks.undo?.())
    expect(screen.getByRole("link", { name: /牙膏/ })).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(20000))
    expect(mocks.deleteMutate).not.toHaveBeenCalled()
  })

  it("sends a pending delete when the page is left before the undo window ends", () => {
    vi.useFakeTimers()
    const view = renderPage()
    fireEvent.click(screen.getByRole("button", { name: /^Delete/ }))
    view.unmount()
    expect(mocks.deleteMutate).toHaveBeenCalledWith("id-1", expect.anything())
  })

  it("keeps the filter in the URL and offers a way out of an empty unread list", () => {
    mocks.filter = "unread"
    mocks.notifications = { items: [], total: 0, unread_count: 0 }
    renderPage()
    expect(screen.getByRole("link", { name: "Unread" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByText("No unread notifications.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Show all notifications" }))
      .toHaveAttribute("href", "/notifications")
  })

  it("shows an error with retry, not the empty state, when the list cannot be read", () => {
    mocks.query = { data: undefined, isError: true, error: new Error("down") }
    renderPage()
    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(screen.queryByText("No notifications.")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()
  })
})
