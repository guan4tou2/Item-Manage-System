import { fireEvent, render, screen, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SettingsSectionLayout } from "@/components/settings/settings-section-layout"
import enMessages from "@/messages/en.json"
import zhMessages from "@/messages/zh-TW.json"

import SettingsPage from "./page"

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  status: vi.fn(),
  refetch: vi.fn(),
  replace: vi.fn(),
  pathname: vi.fn(),
}))

vi.mock("@/lib/hooks/use-profile", () => ({
  useMe: mocks.me,
  useBootstrapAdminStatus: mocks.status,
  useBootstrapAdmin: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: mocks.pathname,
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const adminUser = { id: "u1", email: "admin@example.com", username: "admin", is_admin: true }
const memberUser = { id: "u2", email: "member@example.com", username: "member", is_admin: false }

function setMe(overrides: Record<string, unknown> = {}) {
  mocks.me.mockReturnValue({ isError: false, isFetching: false, data: memberUser, refetch: mocks.refetch, ...overrides })
}

function renderPage(ui = <SettingsPage />, locale = "en", messages: typeof enMessages = enMessages) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  )
}

const t = enMessages.settings
const groups = t.index.groups
const pages = t.index.pages

describe("SettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setMe()
    mocks.status.mockReturnValue({ data: { available: false } })
    mocks.pathname.mockReturnValue("/settings")
  })

  it("lists everyday settings first and keeps optional connections after the core groups", () => {
    setMe({ data: adminUser })
    renderPage()
    const headings = screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)
    expect(headings).toEqual([
      groups.account.title,
      groups.notifications.title,
      groups.family.title,
      groups.data.title,
      groups.connections.title,
      groups.advanced.title,
    ])
    const links = screen.getAllByRole("link").map((node) => node.getAttribute("href"))
    expect(links.slice(0, 3)).toEqual(["/settings/profile", "/settings/password", "/settings/preferences"])
    const connections = screen.getByRole("region", { name: groups.connections.title })
    expect(within(connections).getAllByRole("link").map((node) => node.getAttribute("href"))).toEqual([
      "/settings/linked-accounts",
      "/settings/channels",
      "/settings/assistant",
    ])
  })

  it("shows page names only, without a description under each entry", () => {
    renderPage()
    const row = screen.getByRole("link", { name: pages.backup.title })
    expect(row).toHaveTextContent(new RegExp(`^${pages.backup.title}$`))
    expect(screen.queryByText(pages.backup.keywords)).not.toBeInTheDocument()
  })

  it("hides every admin page from members, including the family group", () => {
    renderPage()
    expect(screen.queryByText(groups.family.title)).not.toBeInTheDocument()
    for (const title of [pages.members.title, enMessages.invites.nav.title, pages.operations.title, pages.audit.title]) {
      expect(screen.queryByText(title)).not.toBeInTheDocument()
    }
    expect(screen.getByRole("link", { name: enMessages.oauth.nav.title })).toHaveAttribute(
      "href",
      "/settings/linked-accounts",
    )
  })

  it("shows admin pages to admins", () => {
    setMe({ data: adminUser })
    renderPage()
    expect(screen.getByRole("link", { name: pages.members.title })).toHaveAttribute("href", "/settings/members")
    expect(screen.getByRole("link", { name: enMessages.invites.nav.title })).toHaveAttribute("href", "/settings/invites")
    expect(screen.getByRole("link", { name: pages.audit.title })).toHaveAttribute("href", "/settings/audit")
  })

  it("searches page names and hidden keywords, ignoring width and case", () => {
    renderPage()
    const search = screen.getByRole("searchbox", { name: enMessages.interface.settingsSearch })
    fireEvent.change(search, { target: { value: "  ＢＡＣＫＵＰ  " } })
    expect(screen.getByRole("link", { name: pages.backup.title })).toBeInTheDocument()
    expect(screen.queryByText(pages.profile.title)).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: "asset inventory" } })
    expect(screen.getByRole("link", { name: pages.data.title })).toHaveAttribute("href", "/settings/data")

    fireEvent.change(search, { target: { value: pages.audit.title } })
    expect(screen.getByText(enMessages.interface.settingsEmpty)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: enMessages.interface.clearQuery }))
    expect(search).toHaveValue("")
    expect(screen.getByText(pages.profile.title)).toBeInTheDocument()
  })

  it("finds the import and export page by 財產清冊 in zh-TW", () => {
    renderPage(<SettingsPage />, "zh-TW", zhMessages as unknown as typeof enMessages)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "財產清冊" } })
    expect(screen.getAllByRole("link")).toHaveLength(1)
    expect(screen.getByRole("link")).toHaveAttribute("href", "/settings/data")
  })

  it("offers a retry when the profile cannot be read", () => {
    setMe({ data: undefined, isError: true })
    renderPage()
    fireEvent.click(screen.getByRole("button", { name: enMessages.state.retry }))
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
  })

  it("only offers to become the administrator when the server says none exists", () => {
    renderPage()
    expect(screen.queryByText(t.bootstrap.prompt)).not.toBeInTheDocument()
    mocks.status.mockReturnValue({ data: { available: true } })
    renderPage()
    expect(screen.getByText(t.bootstrap.prompt)).toBeInTheDocument()
  })

  it("enters the first page on desktop, where the section list stays beside the content", () => {
    const original = window.matchMedia
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia
    renderPage()
    expect(mocks.replace).toHaveBeenCalledWith("/settings/profile")
    window.matchMedia = original
  })
})

describe("SettingsSectionLayout", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setMe({ data: adminUser })
    mocks.status.mockReturnValue({ data: { available: false } })
  })

  it("marks the current page and keeps every section reachable", () => {
    mocks.pathname.mockReturnValue("/settings/invites")
    renderPage(
      <SettingsSectionLayout>
        <p>content</p>
      </SettingsSectionLayout>,
    )
    expect(screen.getByText("content")).toBeInTheDocument()
    const nav = screen.getByRole("navigation", { name: t.title })
    expect(within(nav).getByRole("link", { name: enMessages.invites.nav.title })).toHaveAttribute("aria-current", "page")
    expect(within(nav).getByRole("link", { name: pages.profile.title })).not.toHaveAttribute("aria-current")
    expect(within(nav).queryByRole("heading")).not.toBeInTheDocument()
    expect(within(nav).getAllByRole("link")).toHaveLength(19)
  })

  it("leaves admin pages out of the desktop list for members", () => {
    setMe()
    mocks.pathname.mockReturnValue("/settings/profile")
    renderPage(<SettingsSectionLayout>{null}</SettingsSectionLayout>)
    const nav = screen.getByRole("navigation", { name: t.title })
    expect(within(nav).getAllByRole("link")).toHaveLength(15)
    expect(within(nav).queryByText(groups.family.title)).not.toBeInTheDocument()
  })
})
