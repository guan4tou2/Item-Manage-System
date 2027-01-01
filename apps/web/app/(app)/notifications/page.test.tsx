import { act, fireEvent, render, screen } from "@testing-library/react"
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

vi.mock("sonner", () => ({
  toast: Object.assign(
    (_message: string, options: { action: { onClick: () => void } }) => {
      mocks.undo = options.action.onClick
    },
    { error: vi.fn(), success: vi.fn() },
  ),
}))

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
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <NotificationsPage />
    </NextIntlClientProvider>,
  )
}

describe("NotificationsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    mocks.filter = null
    mocks.query = {}
    mocks.undo = undefined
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
