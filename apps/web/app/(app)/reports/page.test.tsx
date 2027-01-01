import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { ReportRead } from "@/lib/api/reports"
import enMessages from "@/messages/en.json"
import zhMessages from "@/messages/zh-TW.json"

import ReportsPage from "./page"

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  reports: {
    isLoading: false,
    isError: false,
    data: undefined as
      | { items: ReportRead[]; total: number; limit: number; offset: number }
      | undefined,
  },
  prefs: {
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

vi.mock("@/lib/hooks/use-reports", () => ({
  useReports: () => ({ ...mocks.reports, refetch: mocks.refetch }),
}))

vi.mock("@/lib/preferences/use-preferences", () => ({
  usePreferences: () => mocks.prefs,
}))

function makeReport(
  overrides: Partial<ReportRead["payload"]> = {},
  kind: "monthly" | "weekly" = "monthly",
): ReportRead {
  const weekly = kind === "weekly"
  return {
    id: "r1",
    kind,
    period: weekly ? "2026-W42" : "2026-09",
    generated_at: "2026-10-01T00:05:00Z",
    payload: {
      version: 1,
      kind,
      period: weekly ? "2026-W42" : "2026-09",
      timezone: "Asia/Taipei",
      period_start: weekly ? "2026-10-12" : "2026-09-01",
      period_end: weekly ? "2026-10-18" : "2026-09-30",
      generated_at: "2026-10-01T00:05:00Z",
      currency: "TWD",
      totals: { item_count: 3, quantity: 9 },
      activity: {
        items_created: 1,
        items_deleted: 0,
        quantity_in: 4,
        quantity_out: 2,
        loans_out: 0,
        loans_returned: 0,
        loans_overdue: 0,
      },
      expiry: { expiring_soon: 0, expired: 0 },
      valuation: {
        start: "100.00",
        end: "200.00",
        delta: "100.00",
        unpriced_items: 0,
      },
      top_categories: [],
      top_locations: [],
      has_activity: true,
      ...overrides,
    },
  }
}

function renderPage(locale = "en") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "zh-TW" ? zhMessages : enMessages}
    >
      <ReportsPage />
    </NextIntlClientProvider>,
  )
}

describe("ReportsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.reports = {
      isLoading: false,
      isError: false,
      data: { items: [makeReport()], total: 1, limit: 20, offset: 0 },
    }
    mocks.prefs = {
      data: { report_monthly_enabled: true, report_weekly_enabled: false },
    }
  })

  it("announces loading without showing an empty state", () => {
    mocks.reports = { isLoading: true, isError: false, data: undefined }
    renderPage()

    expect(screen.getByRole("status")).toHaveTextContent(enMessages.state.loading)
    expect(screen.queryByText(enMessages.reports.empty.firstMonth)).not.toBeInTheDocument()
  })

  it("has a title and no subtitle", () => {
    renderPage()
    expect(screen.getByRole("heading", { level: 1, name: enMessages.reports.title })).toBeInTheDocument()
    expect(screen.queryByText(/digest/i)).not.toBeInTheDocument()
  })

  it("lists a monthly report as a table row linking to its detail", () => {
    renderPage()

    const row = screen.getByTestId("report-row")
    expect(within(row).getByRole("link", { name: "September 2026" })).toHaveAttribute("href", "/reports/r1")
    expect(row).toHaveTextContent(enMessages.reports.kind.monthly)
    expect(row).toHaveTextContent("+NT$100")
    expect(screen.getByRole("columnheader", { name: enMessages.reports.columns.valueDelta })).toBeInTheDocument()
  })

  it("also renders the phone list with the same link", () => {
    renderPage()
    const list = screen.getByRole("list", { name: enMessages.reports.title })
    expect(within(list).getByRole("link")).toHaveAttribute("href", "/reports/r1")
    expect(list).toHaveTextContent("1 added")
  })

  it("labels a weekly report with its date range", () => {
    mocks.reports.data = { items: [makeReport({}, "weekly")], total: 1, limit: 20, offset: 0 }
    renderPage()

    const row = screen.getByTestId("report-row")
    expect(row).toHaveTextContent(enMessages.reports.kind.weekly)
    expect(within(row).getByRole("link")).toHaveTextContent("2026")
  })

  it("marks a quiet period in text", () => {
    mocks.reports.data = { items: [makeReport({ has_activity: false })], total: 1, limit: 20, offset: 0 }
    renderPage()
    expect(screen.getByTestId("report-row")).toHaveTextContent(enMessages.reports.noActivity)
  })

  it("says when the first report appears when there are none", () => {
    mocks.reports.data = { items: [], total: 0, limit: 20, offset: 0 }
    renderPage()
    expect(screen.getByText(enMessages.reports.empty.firstMonth)).toBeInTheDocument()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })

  it("offers the settings link when both kinds are off", () => {
    mocks.reports.data = { items: [], total: 0, limit: 20, offset: 0 }
    mocks.prefs = { data: { report_monthly_enabled: false, report_weekly_enabled: false } }
    renderPage()
    expect(screen.getByRole("link", { name: enMessages.reports.empty.openSettings })).toHaveAttribute("href", "/settings/reports")
  })

  it("shows an error with a retry and no empty state", async () => {
    const user = userEvent.setup()
    mocks.reports = { isLoading: false, isError: true, data: undefined }
    renderPage()

    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(screen.queryByText(enMessages.reports.empty.firstMonth)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: enMessages.state.retry }))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it("renders zh-TW copy", () => {
    renderPage("zh-TW")
    expect(screen.getByRole("heading", { level: 1, name: "報表" })).toBeInTheDocument()
    expect(screen.getByTestId("report-row")).toHaveTextContent("月報")
  })
})
