import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { OperationsPanel } from "./operations-panel"

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }))

vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))
vi.mock("@/lib/auth/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) => selector({ user: { id: "u1" } }),
}))
vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof import("@/lib/api/client")>()),
  apiFetch: mocks.apiFetch,
}))

const t = enMessages.operations
const overview = {
  checked_at: "2026-12-01T01:00:00Z",
  backup: { verified: null, failed_at: null, unreadable: false },
  runs: [
    { name: "expiry-scan", status: "succeeded", started_at: "2026-12-01T01:00:00Z", errors: 0, stale: false, hours: 24 },
    { name: "notification-digest", status: "failed", started_at: "2026-11-29T01:00:00Z", errors: 2, stale: true, hours: 26 },
    { name: "line-group-digest", status: null, started_at: null, errors: 0, stale: false, hours: 24 },
    { name: "report.weekly", status: null, started_at: null, errors: 0, stale: false, hours: 168 },
  ],
  free_bytes: 50 * 1024 ** 3,
  total_bytes: 100 * 1024 ** 3,
  files: 2,
  media_bytes: 2 * 1024 ** 2,
  notices_24h: 15,
  tested_at: "2026-12-01T00:30:00Z",
  tested_channels: { email: true, telegram: false },
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <OperationsPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("OperationsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.apiFetch.mockResolvedValue({ json: async () => overview })
  })

  it("lists scheduled jobs in a table with Taipei times and flags the failing one", async () => {
    renderPanel()

    const table = await screen.findByRole("table")
    expect(within(table).getByRole("rowheader", { name: t.expiry })).toBeInTheDocument()
    const failing = within(table).getByRole("row", { name: new RegExp(t.digest) })
    expect(failing).toHaveTextContent(t.failed)
    expect(failing).toHaveTextContent("No run for over 26 hours.")
    // 01:00 UTC is 09:00 in Taipei, shown in 24-hour time
    expect(within(table).getByRole("row", { name: new RegExp(t.expiry) })).toHaveTextContent("09:00")
    expect(screen.getByRole("status")).toHaveTextContent("Taipei")
  })

  it("leaves out an optional integration job that never ran, and keeps core jobs that never ran", async () => {
    renderPanel()

    const table = await screen.findByRole("table")
    expect(within(table).queryByText(/LINE/)).not.toBeInTheDocument()
    expect(within(table).queryByText("line-group-digest")).not.toBeInTheDocument()
    expect(within(table).getByRole("row", { name: new RegExp(t.weekly) })).toHaveTextContent(t.none)
  })

  it("names the optional job in words once it has run", async () => {
    mocks.apiFetch.mockResolvedValue({
      json: async () => ({
        ...overview,
        runs: [{ name: "line-group-digest", status: "succeeded", started_at: "2026-12-01T01:00:00Z", errors: 0, stale: false, hours: 24 }],
      }),
    })
    renderPanel()

    expect(await screen.findByRole("rowheader", { name: t.lineGroupDigest })).toBeInTheDocument()
  })

  it("says which channels the last test reached, in words", async () => {
    renderPanel()

    expect(await screen.findByText(`Email: ${t.sent}`)).toBeInTheDocument()
    expect(screen.getByText(`Telegram: ${t.notSent}`)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: t.testLink })).toHaveAttribute("href", "/settings/reminders")
  })

  it("shows a retryable error, then the data after retrying", async () => {
    mocks.apiFetch.mockRejectedValueOnce(new Error("offline"))
    renderPanel()

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(t.error)
    fireEvent.click(within(alert).getByRole("button", { name: enMessages.state.retry }))
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument())
  })
})
