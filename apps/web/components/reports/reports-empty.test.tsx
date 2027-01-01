import { render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, it } from "vitest"

import enMessages from "@/messages/en.json"
import zhMessages from "@/messages/zh-TW.json"

import { ReportsEmpty } from "./reports-empty"

function renderEmpty(
  props: { monthlyEnabled?: boolean; weeklyEnabled?: boolean } = {},
  locale = "en",
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "zh-TW" ? zhMessages : enMessages}
    >
      <ReportsEmpty {...props} />
    </NextIntlClientProvider>,
  )
}

describe("ReportsEmpty", () => {
  const t = enMessages.reports.empty

  it("makes no promise about the schedule before the preferences are known", () => {
    renderEmpty()
    expect(screen.getByText(t.none)).toBeInTheDocument()
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
  })

  it("says when the first monthly report appears", () => {
    renderEmpty({ monthlyEnabled: true, weeklyEnabled: false })
    expect(screen.getByText(t.firstMonth)).toBeInTheDocument()
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
  })

  it("names both schedules when both kinds are enabled", () => {
    renderEmpty({ monthlyEnabled: true, weeklyEnabled: true })
    expect(screen.getByText(t.both)).toBeInTheDocument()
  })

  it("says when the first weekly report appears when only weekly is enabled", () => {
    renderEmpty({ monthlyEnabled: false, weeklyEnabled: true })
    expect(screen.getByText(t.weeklyOnly)).toBeInTheDocument()
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
  })

  it("links to settings only when both report kinds are disabled", () => {
    renderEmpty({ monthlyEnabled: false, weeklyEnabled: false })
    expect(screen.getByText(t.disabled)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: t.openSettings })).toHaveAttribute("href", "/settings/reports")
  })

  it("renders zh-TW copy", () => {
    renderEmpty({ monthlyEnabled: true, weeklyEnabled: false }, "zh-TW")
    expect(screen.getByText(zhMessages.reports.empty.firstMonth)).toBeInTheDocument()
  })
})
