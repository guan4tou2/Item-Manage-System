import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import * as api from "@/lib/api/api-tokens"
import enMessages from "@/messages/en.json"

import { ApiTokensPanel } from "./api-tokens-panel"
import { AssistantPanel } from "./assistant-panel"

const readOnly = vi.hoisted(() => ({ value: false }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))
vi.mock("@/lib/auth/use-readonly", () => ({ useReadOnly: () => readOnly.value }))
vi.mock("@/lib/api/api-tokens", () => ({ createToken: vi.fn(), deleteToken: vi.fn(), listTokens: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const t = enMessages.settings.assistant
const row = (id: string, name: string, access: api.TokenAccess) =>
  ({ id, name, access, last_used_at: null, created_at: "2027-01-01T00:00:00Z" })

function renderPanel(panel = <AssistantPanel />) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={enMessages}>{panel}</NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("AssistantPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readOnly.value = false
    vi.mocked(api.listTokens).mockResolvedValue([row("a1", "Muse", "assistant_write"), row("t1", "CI", "full")])
    vi.mocked(api.createToken).mockResolvedValue({ ...row("a2", "Muse", "assistant_read"), token: "ims_ai_secret" })
    vi.mocked(api.deleteToken).mockResolvedValue(undefined)
  })

  it("says what leaves the site before connecting, and starts with look-up only", async () => {
    renderPanel()
    expect(screen.getByText(t.privacy)).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: t.access.read })).toBeChecked()
    fireEvent.click(screen.getByRole("button", { name: t.create }))
    await waitFor(() => expect(api.createToken).toHaveBeenCalledWith("Muse", "jwt", "assistant_read"))
  })

  it("shows the password once and keeps it out of the text meant for the chat", async () => {
    renderPanel()
    fireEvent.click(screen.getByRole("radio", { name: t.access.write }))
    fireEvent.click(screen.getByRole("button", { name: t.create }))
    expect(await screen.findByLabelText(t.setup.token)).toHaveValue("Bearer ims_ai_secret")
    expect(api.createToken).toHaveBeenCalledWith("Muse", "jwt", "assistant_write")
    const prompt = screen.getByLabelText(t.setup.prompt) as HTMLInputElement
    expect(prompt.value).toContain("/api/assistant/mcp")
    expect(prompt.value).not.toContain("ims_ai_secret")
    // jsdom 是 http://localhost：外面的助理連不到，要先說
    expect(screen.getByRole("alert")).toHaveTextContent(t.setup.notPublic)
    fireEvent.click(screen.getByRole("button", { name: t.setup.done }))
    expect(screen.queryByLabelText(t.setup.token)).not.toBeInTheDocument()
  })

  it("lists only assistant connections and disconnects after confirming", async () => {
    renderPanel()
    fireEvent.click(await screen.findByRole("button", { name: t.removeLabel.replace("{name}", "Muse") }))
    expect(screen.queryByText("CI")).not.toBeInTheDocument()
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: t.removeConfirm }))
    await waitFor(() => expect(api.deleteToken).toHaveBeenCalledWith("a1", "jwt"))
  })

  it("does not offer recording to someone who can only view", async () => {
    readOnly.value = true
    renderPanel()
    expect(screen.queryByRole("radio", { name: t.access.write })).not.toBeInTheDocument()
    expect(await screen.findByText("Muse", { selector: "p" })).toBeInTheDocument()
    expect(screen.queryByText(t.access.write)).not.toBeInTheDocument()
  })

  it("keeps assistant connections out of the API token page", async () => {
    renderPanel(<ApiTokensPanel />)
    expect((await screen.findAllByText("CI")).length).toBeGreaterThan(0)
    expect(screen.queryByText("Muse")).not.toBeInTheDocument()
  })
})
