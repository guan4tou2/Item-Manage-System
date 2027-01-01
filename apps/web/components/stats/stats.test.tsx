import { fireEvent, render, screen, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import type { ReactNode } from "react"
import { describe, expect, it } from "vitest"

import type { TrendPoint, ValueStats } from "@/lib/api/stats"
import enMessages from "@/messages/en.json"

import { BreakdownTable } from "./breakdown-table"
import { shortDay, summariseTrend, TrendChart } from "./trend-chart"
import { ValueSummary } from "./value-summary"

const t = enMessages.stats

function show(node: ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      {node}
    </NextIntlClientProvider>,
  )
}

function value(overrides: Partial<ValueStats> = {}): ValueStats {
  return {
    currency: "TWD",
    total_value: "489.00",
    total_items: 5,
    priced_items: 2,
    unpriced_items: 3,
    by_category: [],
    by_location: [],
    ...overrides,
  } as ValueStats
}

function days(counts: number[]): TrendPoint[] {
  return counts.map((count, index) => ({
    day: `2027-01-${String(index + 1).padStart(2, "0")}`,
    count,
  }))
}

describe("ValueSummary", () => {
  it("shows the total with how many items it covers", () => {
    show(<ValueSummary data={value()} />)
    expect(screen.getByTestId("value-summary")).toHaveTextContent("NT$489")
    expect(screen.getByText(/2 of 5 items have a cost/)).toHaveTextContent("The other 3 have no cost")
  })

  it("does not mention unpriced items when every item has a cost", () => {
    show(<ValueSummary data={value({ priced_items: 5, unpriced_items: 0 })} />)
    expect(screen.queryByText(/no cost/)).not.toBeInTheDocument()
  })

  it("explains what will appear instead of showing a zero total", () => {
    show(<ValueSummary data={value({ total_value: "0", priced_items: 0, unpriced_items: 5 })} />)
    expect(screen.getByText(t.value.zeroTotal)).toBeInTheDocument()
    expect(screen.queryByTestId("value-summary")).not.toBeInTheDocument()
  })
})

describe("TrendChart", () => {
  it("summarises totals, active days and the busiest day", () => {
    expect(summariseTrend(days([0, 2, 5, 0, 1]))).toEqual({
      total: 8,
      activeDays: 3,
      peak: { day: "2027-01-03", count: 5 },
    })
    expect(summariseTrend(days([0, 0])).peak).toBeNull()
    expect(shortDay("2027-01-03")).toBe("1/3")
  })

  it("says so in one sentence when nothing was added", () => {
    show(<TrendChart points={days([0, 0, 0])} />)
    expect(screen.getByText(t.trend.none)).toBeInTheDocument()
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
  })

  it("gives only the sentence when too few days have data to draw a chart", () => {
    show(<TrendChart points={days([0, 5, 0])} />)
    expect(screen.getByText(/5 items added\. The busiest day was 1\/2 \(5\)\./)).toBeInTheDocument()
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })

  it("draws the chart with a text alternative and a data table", () => {
    show(<TrendChart points={days([1, 0, 4, 2])} />)
    expect(screen.getByRole("img")).toHaveAccessibleName(/7 items added/)
    const rows = within(screen.getByRole("table", { hidden: true })).getAllByRole("row", { hidden: true })
    // 標題列＋三個有資料的日子；沒有新增的日子不列出
    expect(rows).toHaveLength(4)
  })
})

describe("BreakdownTable", () => {
  const rows = Array.from({ length: 10 }, (_, index) => ({
    key: String(index),
    name: `Category ${index}`,
    count: 1000 * (10 - index),
    value: index === 0 ? 1234.5 : undefined,
    href: index === 9 ? undefined : `/items?category=${index}`,
  }))

  it("is a real table whose names link to the filtered item list", () => {
    show(<BreakdownTable title="By category" nameHeader="Category" rows={rows} currency="TWD" />)
    const table = screen.getByRole("table", { name: "By category" })
    expect(within(table).getByRole("columnheader", { name: t.columns.value })).toBeInTheDocument()
    const first = within(table).getAllByRole("row")[1]!
    expect(within(first).getByRole("link", { name: "Category 0" })).toHaveAttribute("href", "/items?category=0")
    expect(first).toHaveTextContent("10,000")
    expect(first).toHaveTextContent("NT$1,234.50")
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("—")
  })

  it("leaves out the value column when nothing is priced", () => {
    show(<BreakdownTable title="Tags" nameHeader="Tag" rows={rows} />)
    expect(screen.queryByRole("columnheader", { name: t.columns.value })).not.toBeInTheDocument()
  })

  it("shows the top rows first and the rest on request", () => {
    show(<BreakdownTable title="By category" nameHeader="Category" rows={rows} />)
    expect(screen.getAllByRole("row")).toHaveLength(9)
    const toggle = screen.getByRole("button", { name: "Show all 10" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(toggle)
    expect(screen.getAllByRole("row")).toHaveLength(11)
    expect(screen.getByText("Category 9").closest("a")).toBeNull()
    expect(screen.getByRole("button", { name: "Show the top 8" })).toHaveAttribute("aria-expanded", "true")
  })
})
