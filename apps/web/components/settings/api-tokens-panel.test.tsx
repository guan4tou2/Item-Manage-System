import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import * as api from "@/lib/api/api-tokens"
import { ApiError } from "@/lib/api/client"
import enMessages from "@/messages/en.json"

import { ApiTokensPanel } from "./api-tokens-panel"

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/api/api-tokens", () => ({
  createToken: vi.fn(),
  deleteToken: vi.fn(),
  listTokens: vi.fn(),
}))

vi.mock("@/lib/hooks/use-login-methods", () => ({
  useLoginMethods: () => ({ data: { has_password: true } }),
}))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

const t = enMessages.settings.tokens

const existingToken = {
  id: "t1",
  name: "CI",
  access: "full" as const,
  last_used_at: null,
  created_at: "2026-10-01T00:00:00Z",
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ApiTokensPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("ApiTokensPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.listTokens).mockResolvedValue([existingToken])
    vi.mocked(api.createToken).mockResolvedValue({
      ...existingToken,
      id: "t2",
      name: "Mobile",
      token: "tok_secret",
    })
    vi.mocked(api.deleteToken).mockResolvedValue(undefined)
  })

  it("lists existing tokens in a table with when they were last used", async () => {
    renderPanel()
    const table = await screen.findByRole("table")
    expect(within(table).getByRole("rowheader", { name: "CI" })).toBeInTheDocument()
    expect(within(table).getByText(t.neverUsed)).toBeInTheDocument()
    expect(within(table).getByRole("button", { name: "Delete token “CI”" })).toBeInTheDocument()
  })

  it("creates a token and reveals it once, ready to copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    renderPanel()
    fireEvent.change(screen.getByLabelText(t.nameLabel), { target: { value: "Mobile" } })
    fireEvent.change(screen.getByLabelText(enMessages.settings.password.current), { target: { value: "right-one" } })
    fireEvent.click(screen.getByRole("button", { name: t.create }))

    expect(await screen.findByLabelText(t.created)).toHaveValue("tok_secret")
    expect(vi.mocked(api.createToken)).toHaveBeenCalledWith("Mobile", "jwt", "full", "right-one")
    fireEvent.click(screen.getByRole("button", { name: t.copy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("tok_secret"))
    fireEvent.click(screen.getByRole("button", { name: t.close }))
    expect(screen.queryByLabelText(t.created)).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it("asks for a name instead of disabling the button", async () => {
    renderPanel()
    fireEvent.click(screen.getByRole("button", { name: t.create }))
    expect(await screen.findAllByRole("alert")).toHaveLength(2)
    expect(screen.getByLabelText(t.nameLabel)).toHaveAttribute("aria-invalid", "true")
    expect(vi.mocked(api.createToken)).not.toHaveBeenCalled()
  })

  it("deletes a token only after a confirmation that names it", async () => {
    renderPanel()
    const table = await screen.findByRole("table")
    fireEvent.click(within(table).getByRole("button", { name: "Delete token “CI”" }))
    expect(vi.mocked(api.deleteToken)).not.toHaveBeenCalled()
    const dialog = screen.getByRole("alertdialog", { name: "Delete the API token “CI”?" })
    fireEvent.click(within(dialog).getByRole("button", { name: t.deleteConfirm }))
    await waitFor(() => expect(vi.mocked(api.deleteToken)).toHaveBeenCalledWith("t1", "jwt"))
  })

  it("tells an empty list from a failed load", async () => {
    vi.mocked(api.listTokens).mockResolvedValue([])
    renderPanel()
    expect(await screen.findByText(t.empty)).toBeInTheDocument()
  })

  it("explains a wrong password under the field and keeps the name", async () => {
    vi.mocked(api.createToken).mockRejectedValue(new ApiError(422, { detail: "current_password incorrect" }))
    renderPanel()
    fireEvent.change(screen.getByLabelText(t.nameLabel), { target: { value: "Mobile" } })
    fireEvent.click(screen.getByRole("button", { name: t.create }))
    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.errors.field.missing)
    expect(api.createToken).not.toHaveBeenCalled()
    const password = screen.getByLabelText(enMessages.settings.password.current)
    fireEvent.change(password, { target: { value: "wrong-guess" } })
    fireEvent.click(screen.getByRole("button", { name: t.create }))
    await waitFor(() => expect(password).toHaveAccessibleDescription(
      expect.stringContaining(enMessages.errors.code.current_password_incorrect),
    ))
    expect(screen.getByLabelText(t.nameLabel)).toHaveValue("Mobile")
  })
})
