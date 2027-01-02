import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"
import { NotificationItem } from "./notification-item"
import type { NotificationRead } from "@/lib/api/notifications"

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
)

const baseRow: NotificationRead = {
  id: "id-1",
  user_id: "u1",
  type: "system.welcome",
  title: "Welcome",
  body: "Start from the dashboard.",
  link: "/dashboard",
  read_at: null,
  created_at: new Date().toISOString(),
}

describe("NotificationItem", () => {
  it("renders title and body", () => {
    render(<NotificationItem row={baseRow} onOpen={vi.fn()} onDelete={vi.fn()} />, { wrapper: Provider })
    expect(screen.getByText("Welcome")).toBeInTheDocument()
    expect(screen.getByText("Start from the dashboard.")).toBeInTheDocument()
  })

  it("shows unread dot when read_at is null", () => {
    render(<NotificationItem row={baseRow} onOpen={vi.fn()} onDelete={vi.fn()} />, { wrapper: Provider })
    expect(screen.getByTestId("unread-dot")).toBeInTheDocument()
  })

  it("hides unread dot when row is read", () => {
    render(
      <NotificationItem
        row={{ ...baseRow, read_at: new Date().toISOString() }}
        onOpen={vi.fn()}
        onDelete={vi.fn()}
      />,
      { wrapper: Provider },
    )
    expect(screen.queryByTestId("unread-dot")).not.toBeInTheDocument()
  })

  it("is a link to the target and reports the click so the page can mark it read", () => {
    const onOpen = vi.fn()
    render(<NotificationItem row={baseRow} onOpen={onOpen} onDelete={vi.fn()} />, { wrapper: Provider })
    const link = screen.getByRole("link", { name: /Welcome/ })
    expect(link).toHaveAttribute("href", "/dashboard")
    expect(link).toHaveTextContent("Unread")
    fireEvent.click(link)
    expect(onOpen).toHaveBeenCalledWith(baseRow)
  })

  it("is a button when the notification has nowhere to go", () => {
    const onOpen = vi.fn()
    const row = { ...baseRow, link: null }
    render(<NotificationItem row={row} onOpen={onOpen} onDelete={vi.fn()} />, { wrapper: Provider })
    fireEvent.click(screen.getByRole("button", { name: /^Unread/ }))
    expect(onOpen).toHaveBeenCalledWith(row)
  })

  it("names the delete button after the notification", () => {
    const onDelete = vi.fn()
    render(<NotificationItem row={baseRow} onOpen={vi.fn()} onDelete={onDelete} />, { wrapper: Provider })
    fireEvent.click(screen.getByRole("button", { name: "Delete “Welcome”" }))
    expect(onDelete).toHaveBeenCalledWith(baseRow)
  })

  it("prints relative time in words, not abbreviations", () => {
    const created = new Date(Date.now() - 5 * 60_000).toISOString()
    render(
      <NotificationItem row={{ ...baseRow, created_at: created }} onOpen={vi.fn()} onDelete={vi.fn()} />,
      { wrapper: Provider },
    )
    expect(screen.getByText(/minutes ago|yesterday/)).toBeInTheDocument()
  })

  it.each(["low_stock", "running_out"])("shows a restock action for %s notifications", (type) => {
    render(
      <NotificationItem
        row={{ ...baseRow, type, title: "Low stock", link: "/items/2d34dfdc-0fe8-4af5-949a-55305f1d04e8" }}
        onOpen={vi.fn()}
        onDelete={vi.fn()}
      />,
      { wrapper: Provider },
    )

    expect(screen.getByRole("link", { name: "Review restock" })).toHaveAttribute("href", "/shopping?item=2d34dfdc-0fe8-4af5-949a-55305f1d04e8")
  })

  it("hides the restock action for non-low-stock notifications", () => {
    render(<NotificationItem row={baseRow} onOpen={vi.fn()} onDelete={vi.fn()} />, { wrapper: Provider })

    expect(screen.queryByRole("link", { name: "Review restock" })).not.toBeInTheDocument()
  })
})
