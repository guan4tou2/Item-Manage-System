import { render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import DashboardPage from "./page"

vi.mock("@/components/inventory/household-activity", () => ({ HouseholdActivity: () => null }))
vi.mock("@/components/inventory/inventory-insights", () => ({ InventoryInsights: () => null }))
vi.mock("@/components/dashboard/return-summary", () => ({ DashboardReturnSummary: () => null }))
vi.mock("@/components/home/dashboard-tools", () => ({ DashboardTools: () => null }))
vi.mock("@/components/home/reminders", () => ({ Reminders: () => null }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/hooks/use-stats", () => ({
  useOverview: () => ({ data: undefined, isLoading: false }),
  useRecent: () => ({ data: [], isLoading: false }),
  useLowStock: () => ({ data: [], isLoading: false }),
  useActiveLoans: () => ({ data: [], isLoading: false }),
  useActivity: () => ({ data: [], isLoading: false }),
  useStatsValue: () => ({
    data: {
      currency: "TWD",
      total_value: "1200.00",
      priced_items: 1,
      unpriced_items: 0,
      total_items: 1,
      by_category: [],
      by_location: [],
      by_warehouse: [],
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useExpiryStats: () => ({
    data: {
      expired_count: 2,
      expiring_count: 1,
      reminded_today: false,
      items: [],
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}))

describe("DashboardPage action cards", () => {
  it("presents the expiry card before the low stock card", () => {
    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <DashboardPage />
      </NextIntlClientProvider>,
    )

    const expiry = screen.getByTestId("expiry-card")
    const lowStock = screen.getByText("Low stock alert")
    expect(
      expiry.compareDocumentPosition(lowStock) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it("places the value card after the action cards (§5.1)", () => {
    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <DashboardPage />
      </NextIntlClientProvider>,
    )

    const valueCard = screen.getByTestId("value-card")
    expect(
      screen
        .getByTestId("expiry-card")
        .compareDocumentPosition(valueCard) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      screen
        .getByText(enMessages.dashboard.activeLoans.empty)
        .compareDocumentPosition(valueCard) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByTestId("value-card-link")).toHaveAttribute("href", "/statistics")
  })
})
