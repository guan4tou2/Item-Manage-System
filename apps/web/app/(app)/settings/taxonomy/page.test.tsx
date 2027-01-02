import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import TaxonomyPage from "./page"

const nav = vi.hoisted(() => ({ replace: vi.fn(), params: new URLSearchParams() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/settings/taxonomy",
  useSearchParams: () => nav.params,
}))
vi.mock("@/components/taxonomy/categories-panel", () => ({ CategoriesPanel: () => <p>categories panel</p> }))
vi.mock("@/components/taxonomy/tags-panel", () => ({ TagsPanel: () => <p>tags panel</p> }))

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <TaxonomyPage />
    </NextIntlClientProvider>,
  )
}

describe("TaxonomyPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    nav.params = new URLSearchParams()
  })

  it("holds categories and tags only, and points to the locations page", () => {
    renderPage()
    expect(screen.getByRole("heading", { level: 1, name: "Categories and tags" })).toBeInTheDocument()
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Categories", "Tags"])
    expect(screen.getByText("categories panel")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Manage locations" })).toHaveAttribute("href", "/locations")
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings")
  })

  it("keeps the selected tab in the URL", async () => {
    const user = userEvent.setup()
    const view = renderPage()
    await user.click(screen.getByRole("tab", { name: "Tags" }))
    expect(nav.replace).toHaveBeenCalledWith("/settings/taxonomy?tab=tags", { scroll: false })

    nav.params = new URLSearchParams("tab=tags")
    view.unmount()
    renderPage()
    expect(screen.getByRole("tab", { name: "Tags" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText("tags panel")).toBeInTheDocument()
  })

  it("sends the old locations tab to the locations page", () => {
    nav.params = new URLSearchParams("tab=locations")
    renderPage()
    expect(nav.replace).toHaveBeenCalledWith("/locations")
  })
})
