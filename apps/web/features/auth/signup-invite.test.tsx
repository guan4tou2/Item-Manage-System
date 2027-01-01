import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import { SIGNUP_INVITE_KEY } from "@/lib/auth/signup-invite"
import enMessages from "@/messages/en.json"

import { SignupForm } from "./signup-form"

const mocks = vi.hoisted(() => ({ replace: vi.fn(), options: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }))
vi.mock("./use-auth-options", () => ({ useAuthOptions: mocks.options }))

const INVITE = "a".repeat(43)
const t = enMessages.signup
const invites = enMessages.invites.signup

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function renderForm() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <SignupForm />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText(t.email), { target: { value: "mom@example.com" } })
  fireEvent.change(screen.getByLabelText(t.username), { target: { value: "mom" } })
  fireEvent.change(screen.getByLabelText(t.password), { target: { value: "fake-pass-1234" } })
  fireEvent.click(screen.getByRole("button", { name: t.title }))
}

describe("SignupForm with invites", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    mocks.replace.mockReset()
    mocks.options.mockReturnValue({ providers: [], registration_mode: "invite", invite_required: true })
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    sessionStorage.clear()
    window.history.replaceState(null, "", "/signup")
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().clear()
  })

  it("explains how to get an invite instead of showing a form that cannot succeed", () => {
    renderForm()
    expect(screen.getByText(invites.required)).toBeInTheDocument()
    expect(screen.queryByLabelText(t.email)).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: t.backToLogin })).toHaveAttribute("href", "/login")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("tells the very first visitor that the account becomes the administrator", () => {
    mocks.options.mockReturnValue({ providers: [], registration_mode: "invite", invite_required: false })
    renderForm()
    expect(screen.getByText(invites.bootstrap)).toBeInTheDocument()
    expect(screen.getByLabelText(t.email)).toBeInTheDocument()
  })

  it("takes the invite from the link fragment, hides it, and registers with it", async () => {
    window.history.replaceState(null, "", `/signup#invite=${INVITE}`)
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith("/auth/invites/check")
        ? json({ valid: true, group_name: "Our home", expires_at: null })
        : json({ access_token: "token", user: { id: "1", username: "mom" } }, 201),
    )
    renderForm()

    expect(await screen.findByText('Your invite is valid. You will join “Our home” after creating an account.')).toBeInTheDocument()
    expect(window.location.hash).toBe("")
    const [checkUrl, checkInit] = fetchMock.mock.calls[0] ?? []
    expect(String(checkUrl)).not.toContain(INVITE)
    expect(checkInit).toMatchObject({ method: "POST", body: JSON.stringify({ token: INVITE }) })

    fillAndSubmit()
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/dashboard"))
    const register = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/auth/register"))
    expect(JSON.parse(String(register?.[1]?.body))).toEqual({
      email: "mom@example.com",
      username: "mom",
      password: "fake-pass-1234",
      invite_token: INVITE,
    })
    expect(sessionStorage.getItem(SIGNUP_INVITE_KEY)).toBeNull()
  })

  it("rejects an invite that is no longer valid and forgets it", async () => {
    window.history.replaceState(null, "", `/signup#invite=${INVITE}`)
    fetchMock.mockResolvedValue(json({ valid: false, group_name: null, expires_at: null }))
    renderForm()

    expect(await screen.findByRole("alert")).toHaveTextContent(invites.invalid)
    expect(screen.queryByLabelText(t.email)).not.toBeInTheDocument()
    expect(sessionStorage.getItem(SIGNUP_INVITE_KEY)).toBeNull()
  })

  it("ignores a malformed fragment without asking the server", () => {
    window.history.replaceState(null, "", "/signup#invite=<script>")
    renderForm()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.location.hash).toBe("")
    expect(screen.getByText(invites.required)).toBeInTheDocument()
  })

  it("handles an invite that stops being valid between the check and the submit", async () => {
    window.history.replaceState(null, "", `/signup#invite=${INVITE}`)
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith("/auth/invites/check")
        ? json({ valid: true, group_name: null, expires_at: null })
        : json({ detail: "invite_invalid" }, 403),
    )
    renderForm()
    await screen.findByText(invites.valid)
    fillAndSubmit()

    expect(await screen.findByRole("alert")).toHaveTextContent(invites.invalid)
    expect(mocks.replace).not.toHaveBeenCalled()
    expect(useAuthStore.getState().accessToken).toBeNull()
  })

  it("offers provider sign-up that carries the invite", async () => {
    mocks.options.mockReturnValue({ providers: ["line"], registration_mode: "invite", invite_required: true })
    window.history.replaceState(null, "", `/signup#invite=${INVITE}`)
    fetchMock.mockResolvedValue(json({ valid: true, group_name: null, expires_at: null }))
    renderForm()

    expect(await screen.findByRole("button", { name: "Sign up with LINE" })).toBeInTheDocument()
  })
})
