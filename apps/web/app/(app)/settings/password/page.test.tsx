import { render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import SettingsPasswordPage from "./page"

const mocks = vi.hoisted(() => ({ methods: vi.fn() }))

vi.mock("@/lib/hooks/use-login-methods", () => ({ useLoginMethods: mocks.methods }))
vi.mock("@/components/settings/password-form", () => ({
  PasswordForm: () => <div data-testid="password-form" />,
}))
vi.mock("@/components/settings/logout-all-section", () => ({
  LogoutAllSection: () => <div data-testid="logout-all" />,
}))

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <SettingsPasswordPage />
    </NextIntlClientProvider>,
  )
}

describe("SettingsPasswordPage", () => {
  beforeEach(() => {
    mocks.methods.mockReset()
  })

  it.each([
    ["while sign-in methods load", { data: undefined }],
    ["for an account with a password", { data: { has_password: true } }],
  ])("shows the change-password form %s", (_label, query) => {
    mocks.methods.mockReturnValue(query)
    renderPage()
    expect(screen.getByTestId("password-form")).toBeInTheDocument()
    expect(screen.getByTestId("logout-all")).toBeInTheDocument()
  })

  it("points an account without a password to sign-in methods instead", () => {
    mocks.methods.mockReturnValue({ data: { has_password: false } })
    renderPage()

    expect(screen.queryByTestId("password-form")).not.toBeInTheDocument()
    expect(screen.getByText(enMessages.oauth.settings.noPasswordYet)).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: enMessages.oauth.settings.goToLoginMethods }),
    ).toHaveAttribute("href", "/settings/linked-accounts")
    expect(screen.getByTestId("logout-all")).toBeInTheDocument()
  })
})
