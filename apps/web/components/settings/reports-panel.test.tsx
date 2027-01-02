import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { ReportsPanel } from "./reports-panel"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  refetch: vi.fn(),
  prefs: {
    isPending: false,
    isError: false,
    isFetching: false,
    error: null as unknown,
    data: {
      report_monthly_enabled: true,
      report_weekly_enabled: false,
    } as
      | {
          report_monthly_enabled: boolean
          report_weekly_enabled: boolean
        }
      | undefined,
  },
}))

vi.mock("@/lib/preferences/use-preferences", () => ({
  usePreferences: () => ({ ...mocks.prefs, refetch: mocks.refetch }),
  useUpdatePreferences: () => ({
    isPending: false,
    mutateAsync: mocks.mutateAsync,
  }),
}))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

import { toast } from "sonner"

const t = enMessages.settings.reports

function renderPanel() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ReportsPanel />
    </NextIntlClientProvider>,
  )
}

describe("ReportsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.prefs = {
      isPending: false,
      isError: false,
      isFetching: false,
      error: null as unknown,
      data: {
        report_monthly_enabled: true,
        report_weekly_enabled: false,
      },
    }
    mocks.mutateAsync.mockResolvedValue({
      report_monthly_enabled: false,
      report_weekly_enabled: true,
    })
  })

  it("shows the skeleton while loading", () => {
    mocks.prefs = { ...mocks.prefs, isPending: true, data: undefined }
    renderPanel()
    expect(screen.getByRole("status")).toHaveTextContent(enMessages.state.loading)
  })

  it("renders two labelled switches with their schedule as the description", () => {
    renderPanel()

    const monthly = screen.getByRole("switch", { name: t.toggleTitle })
    expect(monthly).toBeChecked()
    expect(monthly).toHaveAccessibleDescription(t.toggleDescription)
    expect(screen.getByRole("switch", { name: t.weeklyTitle })).not.toBeChecked()
    expect(screen.getByRole("link", { name: t.historyLink })).toHaveAttribute("href", "/reports")
  })

  it("sends only the monthly key, and lets the switch speak for itself", async () => {
    renderPanel()
    fireEvent.click(screen.getByRole("switch", { name: t.toggleTitle }))
    await vi.waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({ report_monthly_enabled: false }),
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("sends only the weekly key", async () => {
    renderPanel()
    fireEvent.click(screen.getByRole("switch", { name: t.weeklyTitle }))
    await vi.waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({ report_weekly_enabled: true }),
    )
  })

  it("keeps the previous value and explains the failure", async () => {
    mocks.mutateAsync.mockRejectedValue(new Error("boom"))
    renderPanel()

    fireEvent.click(screen.getByRole("switch", { name: t.weeklyTitle }))

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(screen.getByRole("switch", { name: t.weeklyTitle })).not.toBeChecked()
  })

  it("retries after a load error", () => {
    mocks.prefs = { ...mocks.prefs, isError: true, error: new Error("x"), data: undefined }
    renderPanel()

    expect(screen.getByText(t.loadError)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: enMessages.state.retry }))
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
  })
})
