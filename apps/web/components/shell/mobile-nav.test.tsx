import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, describe, expect, it, vi } from "vitest"

import messages from "@/messages/zh-TW.json"

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
}))

import { MobileNav } from "./mobile-nav"

function renderNav() {
  return render(
    <NextIntlClientProvider locale="zh-TW" messages={messages}>
      <MobileNav />
    </NextIntlClientProvider>,
  )
}

async function openDrawer(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /開啟選單/ }))
}

describe("MobileNav", () => {
  afterEach(() => vi.restoreAllMocks())

  it("groups the entries under four labelled sections", async () => {
    const user = userEvent.setup()
    renderNav()
    await openDrawer(user)

    const labels = messages.nav.groups
    expect(screen.getByTestId("nav-group-header-inventory")).toHaveTextContent(
      labels.inventory,
    )
    expect(screen.getByTestId("nav-group-header-analysis")).toHaveTextContent(
      labels.analysis,
    )
    expect(screen.getByTestId("nav-group-header-collab")).toHaveTextContent(
      labels.collab,
    )
    expect(screen.getByTestId("nav-group-header-system")).toHaveTextContent(
      labels.system,
    )
  })

  it("expands every group by default", async () => {
    const user = userEvent.setup()
    renderNav()
    await openDrawer(user)

    const inventory = screen.getByTestId("nav-group-items-inventory")
    expect(within(inventory).getByRole("link", { name: messages.nav.dashboard })).toHaveAttribute("aria-current", "page")
    expect(within(inventory).getByText(messages.nav.items)).toBeInTheDocument()
    expect(within(inventory).getByText(messages.nav.scan)).toBeInTheDocument()
    expect(within(inventory).getByText(messages.nav.stocktakes)).toBeInTheDocument()
    expect(within(inventory).getByText(messages.nav.taxonomy)).toBeInTheDocument()
    expect(within(inventory).getByText(messages.nav.locations)).toBeInTheDocument()

    expect(screen.getByTestId("nav-group-header-inventory")).toHaveAttribute(
      "aria-expanded",
      "true",
    )
    expect(
      within(screen.getByTestId("nav-group-items-analysis")).getByText(
        messages.nav.reports,
      ),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId("nav-group-items-collab")).getByText(
        messages.nav.lists,
      ),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId("nav-group-items-system")).getByText(
        messages.nav.settings,
      ),
    ).toBeInTheDocument()
  })

  it("collapses and re-expands a group when its header is clicked", async () => {
    const user = userEvent.setup()
    renderNav()
    await openDrawer(user)

    const header = screen.getByTestId("nav-group-header-analysis")
    await user.click(header)
    expect(header).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId("nav-group-items-analysis")).not.toBeInTheDocument()

    await user.click(header)
    expect(header).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByTestId("nav-group-items-analysis")).toBeInTheDocument()
  })

  it("lists the entries as links, and closes the drawer when one is opened", async () => {
    const user = userEvent.setup()
    renderNav()
    await openDrawer(user)

    const reports = within(screen.getByTestId("nav-group-items-analysis")).getByRole("link", {
      name: messages.nav.reports,
    })
    expect(reports).toHaveAttribute("href", "/reports")
    await user.click(reports)

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("does not emit dialog description warnings", async () => {
    const user = userEvent.setup()
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    renderNav()
    await openDrawer(user)

    const output = [...warnSpy.mock.calls, ...errorSpy.mock.calls]
      .flat()
      .join(" ")
    expect(output).not.toContain("Missing `Description`")
  })

  it("uses a localized label for the close button", async () => {
    const user = userEvent.setup()
    renderNav()

    await openDrawer(user)

    expect(screen.getByRole("button", { name: "關閉選單" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument()
  })
})
