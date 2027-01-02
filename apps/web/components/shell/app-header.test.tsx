import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import messages from "@/messages/zh-TW.json"

const mocks = vi.hoisted(() => ({ pathname: "/dashboard" }))

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}))

vi.mock("./mobile-nav", () => ({
  MobileNav: () => <div data-testid="mobile-nav" />,
}))

vi.mock("./notification-bell", () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}))

vi.mock("./user-menu", () => ({
  UserMenu: () => <div data-testid="user-menu" />,
}))

vi.mock("@/components/pwa/install-pwa-button", () => ({
  InstallPwaButton: () => null,
}))

import { AppHeader } from "./app-header"

function renderHeader() {
  return render(
    <NextIntlClientProvider locale="zh-TW" messages={messages}>
      <AppHeader />
    </NextIntlClientProvider>,
  )
}

describe("AppHeader", () => {
  beforeEach(() => {
    mocks.pathname = "/dashboard"
  })

  it("shows every destination that fits and keeps rarely used tools under More", () => {
    renderHeader()

    const nav = screen.getByRole("navigation")
    // jsdom 沒有版面：所有入口都算放得下
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual([
      messages.nav.dashboard,
      messages.nav.items,
      messages.nav.scan,
      messages.home.shopping,
      messages.home.title,
      messages.nav.vouchers,
      messages.nav.stocktakes,
      messages.nav.locations,
      messages.nav.lists,
      messages.nav.collab,
    ])
    expect(within(nav).getByRole("button", {name: messages.home.more})).toBeInTheDocument()
    expect(
      within(nav).getByRole("button", { name: messages.nav.statistics }),
    ).toBeInTheDocument()
  })

  it("moves destinations that wrap to a second row into More and out of the tab order", async () => {
    // 模擬窄桌面：「清單」「家人共用」換到第二行
    const wrapped = new Set([messages.nav.lists, messages.nav.collab])
    const offsetTop = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return wrapped.has(this.textContent ?? "") ? 44 : 0
    })
    try {
      renderHeader()
      const nav = screen.getByRole("navigation")
      const visible = within(nav).getAllByRole("link").map((link) => link.textContent)
      expect(visible).toContain(messages.nav.locations)
      expect(visible).not.toContain(messages.nav.lists)
      expect(visible).not.toContain(messages.nav.collab)

      await userEvent.setup().click(within(nav).getByRole("button", { name: messages.home.more }))
      expect(screen.getByRole("menuitem", { name: messages.nav.lists })).toBeInTheDocument()
      expect(screen.getByRole("menuitem", { name: messages.nav.collab })).toBeInTheDocument()
      expect(screen.getByRole("menuitem", { name: messages.nav.settings })).toBeInTheDocument()
      expect(screen.queryByRole("menuitem", { name: messages.nav.locations })).toBeNull()
    } finally {
      offsetTop.mockRestore()
    }
  })

  it("opens the statistics menu with links to statistics and reports", async () => {
    const user = userEvent.setup()
    renderHeader()

    await user.click(
      screen.getByRole("button", { name: messages.nav.statistics }),
    )

    expect(
      screen.getByRole("menuitem", { name: messages.nav.statistics }),
    ).toHaveAttribute("href", "/statistics")
    expect(
      screen.getByRole("menuitem", { name: messages.nav.reports }),
    ).toHaveAttribute("href", "/reports")
  })

  it("marks the statistics trigger active on /reports", () => {
    mocks.pathname = "/reports"
    renderHeader()

    expect(
      screen.getByRole("button", { name: messages.nav.statistics }),
    ).toHaveClass("bg-accent")
  })

  it("marks the statistics trigger active on /statistics", () => {
    mocks.pathname = "/statistics"
    renderHeader()

    expect(
      screen.getByRole("button", { name: messages.nav.statistics }),
    ).toHaveClass("bg-accent")
  })

  it("leaves the statistics trigger inactive elsewhere", () => {
    mocks.pathname = "/items"
    renderHeader()

    expect(
      screen.getByRole("button", { name: messages.nav.statistics }),
    ).not.toHaveClass("bg-accent")
  })
})
