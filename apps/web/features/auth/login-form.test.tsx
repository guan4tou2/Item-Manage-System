import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import enMessages from "@/messages/en.json"

import { LoginForm } from "./login-form"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  push: vi.fn(),
  options: vi.fn(),
  startOAuth: vi.fn(),
  leaveTo: vi.fn(),
}))

vi.mock("./use-auth-options", () => ({ useAuthOptions: mocks.options }))
vi.mock("@/lib/api/oauth", () => ({ startOAuth: mocks.startOAuth }))
vi.mock("@/lib/auth/navigate", () => ({ leaveTo: mocks.leaveTo }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useLogin: () => ({
    mutateAsync: mocks.mutateAsync,
    isPending: false,
  }),
}))

function renderForm() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <LoginForm />
    </NextIntlClientProvider>,
  )
}

function submit(username: string, password: string) {
  fireEvent.change(screen.getByLabelText(enMessages.login.username), {
    target: { value: username },
  })
  fireEvent.change(screen.getByLabelText(enMessages.login.password), {
    target: { value: password },
  })
  fireEvent.click(
    screen.getByRole("button", { name: enMessages.login.submit }),
  )
}

describe("LoginForm error copy", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.options.mockReturnValue(null)
    window.history.replaceState(null, "", "/login")
  })

  it("links to account registration", () => {
    renderForm()
    expect(screen.getByRole("link", { name: enMessages.signup.title })).toHaveAttribute("href", "/signup")
  })

  it("shows the rate-limit message on 429", async () => {
    mocks.mutateAsync.mockRejectedValue(
      new ApiError(429, { detail: "too many login attempts" }),
    )

    renderForm()
    submit("alice", "secret1234")

    expect(await screen.findByRole("alert")).toHaveTextContent(
      enMessages.login.tooManyAttempts,
    )
  })

  it("keeps the generic message on 401", async () => {
    mocks.mutateAsync.mockRejectedValue(
      new ApiError(401, { detail: "invalid credentials" }),
    )

    renderForm()
    submit("alice", "wrong-pass")

    expect(await screen.findByRole("alert")).toHaveTextContent(
      enMessages.login.error,
    )
  })

  it("navigates to the dashboard on success", async () => {
    mocks.mutateAsync.mockResolvedValue({ access_token: "token", user: {} })

    renderForm()
    submit("alice", "secret1234")

    await vi.waitFor(() => {
      expect(mocks.push).toHaveBeenCalledWith("/dashboard")
    })
  })

  it("shows no provider buttons unless the site enables them", () => {
    renderForm()
    expect(screen.queryByRole("button", { name: /LINE|Google/ })).not.toBeInTheDocument()
  })

  it("starts provider sign-in with a top-level navigation", async () => {
    mocks.options.mockReturnValue({
      providers: ["line", "google"],
      registration_mode: "invite",
      invite_required: true,
    })
    mocks.startOAuth.mockResolvedValue("https://access.line.me/oauth2/v2.1/authorize?state=s")

    renderForm()
    expect(screen.getByRole("button", { name: "Sign in with Google" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Sign in with LINE" }))

    await vi.waitFor(() => {
      expect(mocks.leaveTo).toHaveBeenCalledWith(
        "https://access.line.me/oauth2/v2.1/authorize?state=s",
      )
    })
    expect(mocks.startOAuth).toHaveBeenCalledWith("line", {})
  })

  it("explains a failed provider sign-in and clears the code from the address bar", async () => {
    window.history.replaceState(null, "", "/login?oauth_error=not_linked")
    renderForm()

    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.oauth.errors.not_linked)
    expect(window.location.search).toBe("")
  })

  it("falls back to a generic message for an unknown provider error code", async () => {
    window.history.replaceState(null, "", "/login?oauth_error=%3Cscript%3E")
    renderForm()

    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.oauth.errors.unknown)
  })
})
