import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import SettingsPage from "./page"

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  refetch: vi.fn(),
}))

vi.mock("@/lib/hooks/use-profile", () => ({
  useMe: mocks.me,
  useBootstrapAdmin: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

const adminUser = { id: "u1", email: "admin@example.com", username: "admin", is_admin: true }
const memberUser = { id: "u2", email: "member@example.com", username: "member", is_admin: false }

function setMe(overrides: Record<string, unknown> = {}) {
  mocks.me.mockReturnValue({
    isLoading: false,
    isError: false,
    data: memberUser,
    refetch: mocks.refetch,
    ...overrides,
  })
}

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <SettingsPage />
    </NextIntlClientProvider>,
  )
}

const t = enMessages.settings

describe("SettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setMe()
  })

  it("filters only accessible settings and restores the list when cleared", () => {
    renderPage()
    const search = screen.getByRole("searchbox", { name: enMessages.interface.settingsSearch })
    fireEvent.change(search, { target: { value: "  ＢＡＣＫＵＰ  " } })
    expect(screen.getByText(t.index.pages.backup.title).closest("a")).toHaveAttribute("href", "/settings/backup")
    expect(screen.queryByText(t.index.pages.profile.title)).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: t.index.pages.audit.title } })
    expect(screen.queryByText(t.index.pages.audit.title)).not.toBeInTheDocument()
    expect(screen.getByText(enMessages.interface.settingsEmpty)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: enMessages.interface.clearQuery }))
    expect(search).toHaveValue("")
    expect(screen.getByText(t.index.pages.profile.title)).toBeInTheDocument()
  })

  it("renders the four groups with working links for admins", () => {
    setMe({ data: adminUser })
    renderPage()

    expect(screen.getByText(t.index.groups.personal.title)).toBeInTheDocument()
    expect(screen.getByText(t.index.groups.notifications.title)).toBeInTheDocument()
    expect(screen.getByText(t.index.groups.integrations.title)).toBeInTheDocument()
    expect(screen.getByText(t.index.groups.admin.title)).toBeInTheDocument()

    expect(
      screen.getByRole("link", { name: new RegExp(t.index.pages.profile.title) }),
    ).toHaveAttribute("href", "/settings/profile")
    expect(
      screen.getByRole("link", { name: new RegExp(t.index.pages.taxonomy.title) }),
    ).toHaveAttribute("href", "/settings/taxonomy")
    expect(
      screen.getByRole("link", { name: new RegExp(t.index.pages.members.title) }),
    ).toHaveAttribute("href", "/settings/members")
    expect(
      screen.getByRole("link", { name: new RegExp(t.index.pages.audit.title) }),
    ).toHaveAttribute("href", "/settings/audit")
    expect(
      screen.getByRole("link", { name: new RegExp(t.index.pages.notifications.title) }),
    ).toHaveAttribute("href", "/settings/notifications")
    expect(
      screen.getByRole("link", { name: new RegExp(t.index.pages.reports.title) }),
    ).toHaveAttribute("href", "/settings/reports")
  })

  it("lists the backup page between tokens and data in the integrations group", () => {
    renderPage()

    const links = screen.getAllByRole("link")
    const indexOf = (title: string) =>
      links.findIndex((el) => el.textContent?.includes(title))
    const backup = indexOf(t.index.pages.backup.title)
    expect(backup).toBeGreaterThan(-1)
    expect(indexOf(t.index.pages.tokens.title)).toBeLessThan(backup)
    expect(backup).toBeLessThan(indexOf(t.index.pages.data.title))
    expect(links[backup]).toHaveAttribute("href", "/settings/backup")
  })

  it("hides the admin group and shows bootstrap guidance for non-admins", () => {
    renderPage()

    expect(screen.queryByText(t.index.groups.admin.title)).toBeNull()
    expect(
      screen.queryByRole("link", { name: new RegExp(t.index.pages.members.title) }),
    ).toBeNull()
    expect(screen.getByText(t.bootstrap.prompt)).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: new RegExp(t.index.pages.channels.title) }),
    ).toHaveAttribute("href", "/settings/channels")
  })

  it("shows skeleton cards while the profile query loads", () => {
    setMe({ isLoading: true, data: undefined })
    renderPage()

    expect(screen.getByLabelText(t.index.loading)).toBeInTheDocument()
    expect(screen.queryByText(t.index.groups.personal.title)).toBeNull()
  })

  it("shows a retryable error state when the profile query fails", () => {
    setMe({ isError: true, data: undefined })
    renderPage()

    expect(screen.getByText(t.index.loadError)).toBeInTheDocument()
    expect(screen.queryByText(t.index.groups.personal.title)).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: t.index.retry }))
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
  })

  it("lists sign-in methods for everyone and invites only for admins (Phase 54)", () => {
    const first = renderPage()
    expect(
      screen.getByRole("link", { name: new RegExp(enMessages.oauth.nav.title) }),
    ).toHaveAttribute("href", "/settings/linked-accounts")
    expect(screen.queryByText(enMessages.invites.nav.title)).not.toBeInTheDocument()
    first.unmount()

    setMe({ data: adminUser })
    renderPage()
    expect(
      screen.getByRole("link", { name: new RegExp(enMessages.invites.nav.title) }),
    ).toHaveAttribute("href", "/settings/invites")

    // 搜尋也涵蓋這兩個入口的說明文字
    const search = screen.getByRole("searchbox", { name: enMessages.interface.settingsSearch })
    fireEvent.change(search, { target: { value: "invite links" } })
    expect(screen.getByText(enMessages.invites.nav.title)).toBeInTheDocument()
    expect(screen.queryByText(enMessages.oauth.nav.title)).not.toBeInTheDocument()
  })
})
