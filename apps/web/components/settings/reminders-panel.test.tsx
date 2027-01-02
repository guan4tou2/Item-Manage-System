import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import type { JobStatus } from "@/lib/api/jobs"
import enMessages from "@/messages/en.json"

import { RemindersPanel } from "./reminders-panel"

const mocks = vi.hoisted(() => ({
  useJobStatus: vi.fn(),
  me: vi.fn(),
  apiFetch: vi.fn(),
}))

vi.mock("@/lib/hooks/use-profile", () => ({ useMe: mocks.me }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))
vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof import("@/lib/api/client")>()),
  apiFetch: mocks.apiFetch,
}))

const channelStatus = vi.hoisted(() => ({ serverHas: vi.fn<() => boolean | undefined>(() => true) }))
vi.mock("@/components/settings/use-channel-status", () => ({
  useServerHasExternalChannels: channelStatus.serverHas,
}))
vi.mock("@/lib/hooks/use-job-status", () => ({
  useJobStatus: mocks.useJobStatus,
}))

const t = enMessages.settings.reminders

function setStatus(overrides: Record<string, unknown> = {}) {
  mocks.useJobStatus.mockReturnValue({
    isPending: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
    refetch: vi.fn(),
    ...overrides,
  })
}

const thresholds = {
  stale_after_hours: 26,
  advance_days: [30, 7, 0],
  expired_stop_days: 14,
}

const freshRun: JobStatus["last_run"] = {
  status: "succeeded",
  started_at: "2026-10-16T01:00:03Z",
  finished_at: "2026-10-16T01:00:05Z",
  result: { processed: 3, emitted: 2, errors: [] },
}

function renderPanel() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <RemindersPanel />
    </NextIntlClientProvider>,
  )
}

describe("RemindersPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setStatus()
    mocks.me.mockReturnValue({ data: { is_admin: false } })
  })

  it("shows a skeleton while loading", () => {
    setStatus({ isPending: true })
    renderPanel()
    expect(screen.getByRole("status")).toHaveTextContent(enMessages.state.loading)
  })

  it("shows a retryable error state", () => {
    const refetch = vi.fn()
    setStatus({ isError: true, error: new Error("x"), refetch })
    renderPanel()
    expect(screen.getByRole("alert")).toHaveTextContent(t.loadFailed)
    fireEvent.click(screen.getByRole("button", { name: enMessages.state.retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it("lists the reminder times and says plainly that the job never ran, without setup steps", () => {
    setStatus({ data: { job_name: "expiry-scan", thresholds, last_run: null, stale: true } })
    const { container } = renderPanel()

    expect(screen.getByText("30 days before expiry")).toBeInTheDocument()
    expect(screen.getByText(t.thresholdDueToday)).toBeInTheDocument()
    expect(screen.getByText(t.lastRunNever)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(t.warnNever))).toHaveTextContent(t.warnAskAdmin)
    expect(container.textContent).not.toMatch(/cron|curl|PAT|crontab/i)
    expect(container.querySelector("code")).toBeNull()
  })

  it("points administrators to system health when the job is overdue", () => {
    mocks.me.mockReturnValue({ data: { is_admin: true } })
    setStatus({ data: { job_name: "expiry-scan", thresholds, last_run: freshRun, stale: true } })
    renderPanel()

    expect(screen.getByText(/No run for over 26 hours/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: t.warnAdminLink })).toHaveAttribute("href", "/settings/operations")
  })

  it("shows a healthy last run without warnings", () => {
    setStatus({ data: { job_name: "expiry-scan", thresholds, last_run: freshRun, stale: false } })
    renderPanel()

    expect(screen.getByText(t.lastRunSucceeded)).toBeInTheDocument()
    expect(screen.getByText("3 checked, 2 reminders sent")).toBeInTheDocument()
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    expect(screen.queryByText(new RegExp(t.warnAskAdmin))).not.toBeInTheDocument()
  })

  it("surfaces a failed last run", () => {
    setStatus({
      data: { job_name: "expiry-scan", thresholds, last_run: { ...freshRun, status: "failed" }, stale: false },
    })
    renderPanel()

    expect(screen.getByText(t.lastRunFailed)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(t.warnFailed))).toBeInTheDocument()
  })

  it("names each channel in words when a test notification is sent", async () => {
    setStatus({ data: { job_name: "expiry-scan", thresholds, last_run: freshRun, stale: false } })
    mocks.apiFetch.mockResolvedValue({
      json: async () => ({ in_app: true, channels: { email: true, telegram: false } }),
    })
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: t.testSend }))

    await waitFor(() =>
      expect(screen.getByText("In-app notification created. Email: sent, Telegram: not sent")).toBeInTheDocument(),
    )
  })

  it("says nothing about linking channels when the server has none set up", async () => {
    channelStatus.serverHas.mockReturnValue(false)
    setStatus({ data: { job_name: "expiry-scan", thresholds, last_run: freshRun, stale: false } })
    mocks.apiFetch.mockResolvedValue({ json: async () => ({ in_app: true, channels: {} }) })
    renderPanel()

    expect(screen.getByText(t.testDescriptionInApp)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: t.testSend }))
    await waitFor(() => expect(screen.getByText(t.testInAppDone)).toBeInTheDocument())
    expect(screen.queryByText(t.testInAppOnly)).not.toBeInTheDocument()
    channelStatus.serverHas.mockReturnValue(true)
  })

  it("explains the once-a-minute limit", async () => {
    setStatus({ data: { job_name: "expiry-scan", thresholds, last_run: freshRun, stale: false } })
    mocks.apiFetch.mockRejectedValue(new ApiError(429, { detail: "test delivery available once per minute" }))
    renderPanel()

    fireEvent.click(screen.getByRole("button", { name: t.testSend }))

    await waitFor(() =>
      expect(
        screen.getByText(enMessages.errors.code.test_delivery_available_once_per_minute),
      ).toBeInTheDocument(),
    )
  })
})
