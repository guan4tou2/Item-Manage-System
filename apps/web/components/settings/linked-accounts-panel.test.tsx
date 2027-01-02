import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import { LinkedAccountsPanel } from "./linked-accounts-panel"

const mocks = vi.hoisted(() => ({ leaveTo: vi.fn(), success: vi.fn(), error: vi.fn() }))
vi.mock("@/lib/auth/navigate", () => ({ leaveTo: mocks.leaveTo }))
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }))

const t = enMessages.oauth.settings
const google = {
  provider: "google",
  display_name: "Mom",
  email: "mom@example.com",
  created_at: "2027-01-01T00:00:00Z",
  last_login_at: null,
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <LinkedAccountsPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

function row(name: string) {
  const item = screen.getByText(name, { selector: "span" }).closest("li")
  if (!item) throw new Error(`no row for ${name}`)
  return within(item)
}

describe("LinkedAccountsPanel", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    useAuthStore.setState({ accessToken: "access", user: null })
    window.history.replaceState(null, "", "/settings/linked-accounts")
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().clear()
  })

  it("lists every sign-in method and starts linking with a top-level navigation", async () => {
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).endsWith("/users/me/identities/line/link")) {
        expect(init?.method).toBe("POST")
        const sent = JSON.parse(String(init?.body)) as { current_password?: string }
        if (sent.current_password !== "right-one") return json({ detail: "current_password incorrect" }, 422)
        return json({ authorization_url: "https://access.line.me/oauth2/v2.1/authorize?state=s" })
      }
      return json({ has_password: true, identities: [google], providers: ["line", "google"] })
    })
    renderPanel()

    expect(await screen.findByText(t.passwordSet)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: t.changePassword })).toHaveAttribute("href", "/settings/password")
    expect(row("Google").getByText(t.linked)).toBeInTheDocument()
    expect(row("Google").getByText(/Mom/)).toBeInTheDocument()
    expect(row("LINE").getByText(t.notLinked)).toBeInTheDocument()

    fireEvent.click(row("LINE").getByRole("button", { name: "Link LINE" }))
    const password = row("LINE").getByLabelText(enMessages.settings.password.current)
    const go = () => fireEvent.click(row("LINE").getByRole("button", { name: "Continue to LINE" }))
    go()
    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.errors.field.missing)
    fireEvent.change(password, { target: { value: "wrong-guess" } })
    go()
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(
      enMessages.errors.code.current_password_incorrect,
    ))
    expect(mocks.leaveTo).not.toHaveBeenCalled()
    fireEvent.change(password, { target: { value: "right-one" } })
    go()
    await waitFor(() =>
      expect(mocks.leaveTo).toHaveBeenCalledWith("https://access.line.me/oauth2/v2.1/authorize?state=s"),
    )
  })

  it("unlinks after confirmation", async () => {
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === "DELETE"
        ? json({ has_password: true, identities: [], providers: ["line", "google"] })
        : json({ has_password: true, identities: [google], providers: ["line", "google"] }),
    )
    renderPanel()

    fireEvent.click(await screen.findByRole("button", { name: "Unlink Google" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Unlink Google?")
    fireEvent.click(within(dialog).getByRole("button", { name: t.confirmUnlink }))

    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Google unlinked"))
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")
    expect(String(call?.[0])).toMatch(/\/users\/me\/identities\/google$/)
    await waitFor(() => expect(row("Google").getByText(t.notLinked)).toBeInTheDocument())
  })

  it("does not offer to remove the only sign-in method, and lets the user set a password", async () => {
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith("/users/me/initial-password")
        ? json({ success: true, access_token: "rotated", token_type: "bearer" })
        : json({ has_password: false, identities: [google], providers: ["line", "google"] }),
    )
    renderPanel()

    expect(await screen.findByText(t.passwordUnset)).toBeInTheDocument()
    expect(row("Google").getByRole("button", { name: "Unlink Google" })).toBeDisabled()
    expect(row("Google").getByText(t.lastMethod)).toBeInTheDocument()

    const save = screen.getByRole("button", { name: t.savePassword })
    expect(save).toBeEnabled()
    fireEvent.change(screen.getByLabelText(t.newPassword), { target: { value: "fake-pass-1234" } })
    fireEvent.change(screen.getByLabelText(t.confirmPassword), { target: { value: "different-pass" } })
    fireEvent.click(save)
    expect(await screen.findByText(t.mismatch)).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/users/me/initial-password"))).toBe(false)
    fireEvent.change(screen.getByLabelText(t.confirmPassword), { target: { value: "fake-pass-1234" } })
    fireEvent.click(save)

    await waitFor(() => expect(mocks.success).toHaveBeenCalled())
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/users/me/initial-password"))
    expect(call?.[1]).toMatchObject({ body: JSON.stringify({ new_password: "fake-pass-1234" }) })
    // 舊 token 已失效：新的 access token 要寫回 store
    expect(useAuthStore.getState().accessToken).toBe("rotated")
  })

  it("explains when the server refuses to remove the last method", async () => {
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === "DELETE"
        ? json({ detail: "last_login_method" }, 409)
        : json({ has_password: true, identities: [google], providers: ["google"] }),
    )
    renderPanel()
    fireEvent.click(await screen.findByRole("button", { name: "Unlink Google" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: t.confirmUnlink }))

    expect(await screen.findByRole("alert")).toHaveTextContent(t.lastMethod)
  })

  it("keeps a linked account visible after the site disables its provider", async () => {
    fetchMock.mockResolvedValue(json({ has_password: true, identities: [google], providers: [] }))
    renderPanel()

    expect(await screen.findByText(t.linked + t.unavailable)).toBeInTheDocument()
    expect(row("Google").getByRole("button", { name: "Unlink Google" })).toBeEnabled()
    expect(screen.queryByText("LINE")).not.toBeInTheDocument()
  })

  it.each([
    ["?linked=google", "status", "Google account linked."],
    ["?oauth_error=identity_in_use", "alert", enMessages.oauth.errors.identity_in_use],
    ["?oauth_error=whatever", "alert", enMessages.oauth.errors.unknown],
  ])("reports the result of a link flow (%s)", async (query, role, message) => {
    window.history.replaceState(null, "", `/settings/linked-accounts${query}`)
    fetchMock.mockResolvedValue(json({ has_password: true, identities: [], providers: ["google"] }))
    renderPanel()

    expect(await screen.findByText(message)).toHaveAttribute("role", role)
    expect(window.location.search).toBe("")
  })

  it("offers a retry when the methods cannot be loaded", async () => {
    fetchMock.mockResolvedValue(json({ detail: "boom" }, 500))
    renderPanel()

    expect(await screen.findByText(t.loadError)).toBeInTheDocument()
    fetchMock.mockResolvedValue(json({ has_password: true, identities: [], providers: [] }))
    fireEvent.click(screen.getByRole("button", { name: enMessages.state.retry }))
    expect(await screen.findByText(t.noProviders)).toBeInTheDocument()
  })
})
