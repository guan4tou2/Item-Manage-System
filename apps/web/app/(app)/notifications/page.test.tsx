import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { NotificationListResponse, NotificationRead } from "@/lib/api/notifications"
import enMessages from "@/messages/en.json"

import NotificationsPage from "./page"

const mocks = vi.hoisted(() => ({
  deleteMutate: vi.fn(),
  markAllMutate: vi.fn(),
  markReadMutateAsync: vi.fn(),
  push: vi.fn(),
  notifications: {
    items: [] as NotificationRead[],
    total: 0,
    unread_count: 0,
  } as NotificationListResponse,
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock("@/lib/hooks/use-notifications", () => ({
  useNotifications: () => ({ isLoading: false, data: mocks.notifications }),
  useMarkNotificationRead: () => ({
    isPending: false,
    mutateAsync: mocks.markReadMutateAsync,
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
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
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
    mocks.notifications = {
      items: [lowStockRow],
      total: 1,
      unread_count: 1,
    }
    mocks.markReadMutateAsync.mockResolvedValue({
      ...lowStockRow,
      read_at: new Date().toISOString(),
    })
  })

  it("marks unread notifications read before navigating", async () => {
    let resolveRead: (value: NotificationRead) => void = () => undefined
    mocks.markReadMutateAsync.mockImplementation(
      () =>
        new Promise<NotificationRead>((resolve) => {
          resolveRead = resolve
        }),
    )

    renderPage()

    fireEvent.click(screen.getByRole("button", { name: /open notification/i }))

    expect(screen.getByRole("listitem", { name: /牙膏/ })).toHaveAttribute(
      "aria-busy",
      "true",
    )
    expect(mocks.push).not.toHaveBeenCalled()

    resolveRead({ ...lowStockRow, read_at: new Date().toISOString() })

    await waitFor(() => {
      expect(mocks.markReadMutateAsync).toHaveBeenCalledWith("id-1")
      expect(mocks.push).toHaveBeenCalledWith("/items/2d34dfdc-0fe8-4af5-949a-55305f1d04e8")
    })
  })

  it("opens already-read notifications without marking read again", () => {
    mocks.notifications = {
      items: [{ ...lowStockRow, read_at: new Date().toISOString() }],
      total: 1,
      unread_count: 0,
    }

    renderPage()

    fireEvent.click(screen.getByRole("button", { name: /open notification/i }))

    expect(mocks.markReadMutateAsync).not.toHaveBeenCalled()
    expect(mocks.push).toHaveBeenCalledWith("/items/2d34dfdc-0fe8-4af5-949a-55305f1d04e8")
  })

  it("links a low-stock notification to the matching shopping suggestion", () => {
    renderPage()
    expect(screen.getByRole("link", { name: "Review restock" }))
      .toHaveAttribute("href", "/shopping?item=2d34dfdc-0fe8-4af5-949a-55305f1d04e8")
  })
})
