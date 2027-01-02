import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { NotificationSchedulePanel } from "./notification-schedule-panel"

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }))

vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))
vi.mock("@/lib/auth/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) => selector({ user: { id: "u1" } }),
}))
vi.mock("@/lib/hooks/use-job-status", () => ({ useJobStatus: () => ({ data: undefined }) }))
vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof import("@/lib/api/client")>()),
  apiFetch: mocks.apiFetch,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const t = enMessages.notificationSchedule
const base = {
  timezone: "Asia/Taipei",
  quiet_start: null,
  quiet_end: null,
  digest_time: null,
  digest_channel: "in_app",
  last_digest_on: null,
}

function serve(schedule: Record<string, unknown>) {
  mocks.apiFetch.mockImplementation(async (_path: string, init?: { method?: string; body?: string }) => ({
    json: async () => (init?.method === "PUT" ? { ...schedule, ...JSON.parse(init.body ?? "{}") } : schedule),
  }))
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <NotificationSchedulePanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("NotificationSchedulePanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("offers quiet hours when the account has a channel outside the app", async () => {
    serve({ ...base, available_channels: ["in_app", "email"] })
    renderPanel()

    expect(await screen.findByRole("switch", { name: t.quiet })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: t.title })).toBeInTheDocument()
    expect(screen.getByLabelText(t.timezone)).toBeInTheDocument()
  })

  it("shows only the daily digest when notifications stay in the app (the default home setup)", async () => {
    serve({ ...base, available_channels: ["in_app"] })
    renderPanel()

    expect(await screen.findByRole("switch", { name: t.digest })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: t.digest })).toBeInTheDocument()
    expect(screen.queryByRole("switch", { name: t.quiet })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(t.timezone)).not.toBeInTheDocument()
    expect(screen.getByText(t.digestHelpInApp)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch", { name: t.digest }))
    expect(screen.getByLabelText(t.timezone)).toBeInTheDocument()
  })

  it("keeps a stored quiet period untouched when it is not shown", async () => {
    serve({ ...base, quiet_start: "22:00", quiet_end: "07:00", available_channels: ["in_app"] })
    renderPanel()

    fireEvent.click(await screen.findByRole("button", { name: t.save }))
    await waitFor(() => {
      const put = mocks.apiFetch.mock.calls.find(([, init]) => init?.method === "PUT")
      expect(JSON.parse(put?.[1].body)).toMatchObject({ quiet_start: "22:00", quiet_end: "07:00", digest_time: null })
    })
  })

  it("flags equal start and end times on the field instead of saving", async () => {
    serve({ ...base, quiet_start: "22:00", quiet_end: "22:00", available_channels: ["in_app", "email"] })
    renderPanel()

    fireEvent.click(await screen.findByRole("button", { name: t.save }))
    expect(await screen.findByRole("alert")).toHaveTextContent(t.differentTimes)
    expect(mocks.apiFetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false)
  })
})
