import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError, NetworkError } from "@/lib/api/client"
import type { AuthOptions } from "@/lib/api/oauth"
import enMessages from "@/messages/en.json"

import { LoginForm } from "./login-form"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  push: vi.fn(),
  options: vi.fn(),
  startOAuth: vi.fn(),
  leaveTo: vi.fn(),
}))

vi.mock("./use-auth-options", () => ({ useAuthOptionsState: mocks.options }))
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

function ready(options: AuthOptions | null, status: "loading" | "ready" | "failed" = "ready") {
  mocks.options.mockReturnValue({ status, options, retry: vi.fn() })
}

const OPEN: AuthOptions = { providers: [], registration_mode: "open", invite_required: false }
const INVITE: AuthOptions = { providers: [], registration_mode: "invite", invite_required: true }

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
    ready(OPEN)
    sessionStorage.clear()
    window.history.replaceState(null, "", "/login")
  })

  it("returns to the page the session ended on", async () => {
    window.history.replaceState(null, "", "/login?next=%2Fitems%2Fnew%3Ftemplate%3D3")
    mocks.mutateAsync.mockResolvedValue(undefined)
    renderForm()
    submit("alice", "secret1234")
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/items/new?template=3"))
  })

  it.each(["https%3A%2F%2Fevil.example.net", "%2F%2Fevil.example.net", "%2F%5Cevil.example.net", "%2Flogin"])(
    "goes to the dashboard instead of the unsafe next %s",
    async (next) => {
      window.history.replaceState(null, "", `/login?next=${next}`)
      mocks.mutateAsync.mockResolvedValue(undefined)
      renderForm()
      submit("alice", "secret1234")
      await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/dashboard"))
    },
  )

  it("links to account registration", () => {
    renderForm()
    expect(screen.getByRole("link", { name: enMessages.signup.title })).toHaveAttribute("href", "/signup")
  })

  it("tells an invite-only visitor how to get an account instead of linking to sign-up", () => {
    ready(INVITE)
    renderForm()
    expect(screen.getByText(enMessages.login.inviteOnly)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: enMessages.signup.title })).not.toBeInTheDocument()
  })

  it("keeps the sign-up link for a visitor who arrived with an invite", async () => {
    sessionStorage.setItem("ims.signupInvite", "tok")
    ready(INVITE)
    renderForm()
    expect(await screen.findByRole("link", { name: enMessages.signup.title })).toHaveAttribute("href", "/signup")
  })

  it("says the first account needs no invite only while the site has no accounts", () => {
    ready({ providers: [], registration_mode: "invite", invite_required: false })
    renderForm()
    expect(screen.getByText(enMessages.login.noAccounts)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: enMessages.login.createFirstAccount })).toHaveAttribute("href", "/signup")
  })

  it("shows no sign-up footer until the site settings are known", () => {
    ready(null, "loading")
    renderForm()
    expect(screen.queryByRole("link", { name: enMessages.signup.title })).not.toBeInTheDocument()
    expect(screen.queryByText(enMessages.login.inviteOnly)).not.toBeInTheDocument()
  })

  it("marks empty fields inline, lists them, and does not call the server", async () => {
    renderForm()
    fireEvent.click(screen.getByRole("button", { name: enMessages.login.submit }))

    const username = screen.getByLabelText(enMessages.login.username)
    const password = screen.getByLabelText(enMessages.login.password)
    expect(username).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(username).toHaveAccessibleDescription(enMessages.errors.field.missing)
    expect(screen.getByRole("link", { name: new RegExp(enMessages.login.username) })).toHaveAttribute("href", "#username")
    expect(mocks.mutateAsync).not.toHaveBeenCalled()

    fireEvent.change(username, { target: { value: "alice" } })
    expect(username).toHaveAttribute("aria-invalid", "false")
  })

  it("focuses the only invalid field instead of showing a summary", () => {
    renderForm()
    fireEvent.change(screen.getByLabelText(enMessages.login.username), { target: { value: "alice" } })
    fireEvent.click(screen.getByRole("button", { name: enMessages.login.submit }))
    expect(screen.getByLabelText(enMessages.login.password)).toHaveFocus()
    expect(screen.queryByRole("link", { name: new RegExp(enMessages.login.password) })).not.toBeInTheDocument()
  })

  it("shows how long to wait when the server sends Retry-After with a 429", async () => {
    mocks.mutateAsync.mockRejectedValue(
      new ApiError(429, { detail: "too many login attempts" }, 42),
    )
    renderForm()
    submit("alice", "secret1234")
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign-in is paused for 42 seconds")
    expect(screen.getByLabelText(enMessages.login.username)).toHaveValue("alice")
  })

  it("rounds a long lockout up to minutes", async () => {
    mocks.mutateAsync.mockRejectedValue(
      new ApiError(429, { detail: "too many login attempts" }, 890),
    )
    renderForm()
    submit("alice", "secret1234")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sign-in is paused for 15 minutes. The correct password will not work until then.",
    )
  })

  it("falls back to a plain throttle message without Retry-After", async () => {
    mocks.mutateAsync.mockRejectedValue(new ApiError(429, { detail: "too many login attempts" }))
    renderForm()
    submit("alice", "secret1234")
    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.login.paused)
  })

  it("uses one message for a wrong password and an unknown username, keeps the input and focuses the password", async () => {
    mocks.mutateAsync.mockRejectedValue(new ApiError(401, { detail: "invalid credentials" }))
    renderForm()
    submit("  alice ", "wrong-pass")

    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.login.error)
    expect(mocks.mutateAsync).toHaveBeenCalledWith({ username: "alice", password: "wrong-pass" })
    expect(screen.getByLabelText(enMessages.login.username)).toHaveValue("  alice ")
    expect(screen.getByLabelText(enMessages.login.password)).toHaveValue("wrong-pass")
    expect(screen.getByLabelText(enMessages.login.password)).toHaveFocus()
  })

  it("says the server is unreachable instead of blaming the password", async () => {
    mocks.mutateAsync.mockRejectedValue(new NetworkError(new TypeError("Failed to fetch")))
    renderForm()
    submit("alice", "secret1234")
    const alert = await screen.findByRole("alert")
    expect(alert).not.toHaveTextContent(enMessages.login.error)
    expect(alert).toHaveTextContent(enMessages.errors.network)
  })

  it("lets the password be shown and hidden", () => {
    renderForm()
    const password = screen.getByLabelText(enMessages.login.password)
    const toggle = screen.getByRole("button", { name: enMessages.auth.showPassword })
    expect(password).toHaveAttribute("type", "password")
    expect(password).toHaveAttribute("autocomplete", "current-password")
    fireEvent.click(toggle)
    expect(password).toHaveAttribute("type", "text")
    expect(toggle).toHaveAttribute("aria-pressed", "true")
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
    ready({ providers: ["line", "google"], registration_mode: "invite", invite_required: true })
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
