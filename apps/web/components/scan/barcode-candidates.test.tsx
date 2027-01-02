import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"
import type { BarcodeLocalMatch } from "@/lib/api/barcodes"

import { BarcodeCandidates } from "./barcode-candidates"

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  apiFetch: vi.fn(async () => ({
    ok: true,
    status: 200,
    blob: async () => new Blob(["png"], { type: "image/png" }),
  })),
}))

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
)

const matches: BarcodeLocalMatch[] = [
  {
    id: "item-1",
    name: "Milk",
    quantity: 2,
    image_id: "img-1",
    location_path: "1F / Kitchen / Top shelf",
  },
  {
    id: "item-2",
    name: "Milk (spare)",
    quantity: 1,
    image_id: null,
    location_path: null,
  },
]

describe("BarcodeCandidates", () => {
  it("renders count, names, location paths, quantities, and thumbnails", async () => {
    render(<BarcodeCandidates matches={matches} />, { wrapper: Provider })

    expect(screen.getByText("2 matching items")).toBeInTheDocument()
    expect(screen.getByText("Milk")).toBeInTheDocument()
    expect(screen.getByText("1F / Kitchen / Top shelf")).toBeInTheDocument()
    expect(screen.getByText("2")).toBeInTheDocument()
    expect(screen.getByText("1")).toBeInTheDocument()
    // 縮圖需 Bearer：經 AuthImage 轉 object URL 呈現
    // 只斷言是 blob URL：實際字串取決於執行環境有沒有原生的 URL.createObjectURL
    // （有的話 vitest.setup 的替身不會安裝），不該寫死成 "blob:mock"。
    expect(await screen.findByAltText("")).toHaveAttribute("src", expect.stringMatching(/^blob:/))
    // 無位置 → fallback 文案
    expect(screen.getByText("No location set")).toBeInTheDocument()
  })

  it("links each candidate to the item page", () => {
    render(<BarcodeCandidates matches={matches} />, { wrapper: Provider })

    const links = screen.getAllByRole("link")
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/items/item-1",
      "/items/item-2",
    ])
  })

  it("keeps the user on the scan page when a selection handler is given", () => {
    const onSelect = vi.fn()
    render(<BarcodeCandidates matches={matches} onSelect={onSelect} />, { wrapper: Provider })

    fireEvent.click(screen.getAllByRole("link")[1] as HTMLElement)

    expect(onSelect).toHaveBeenCalledWith("item-2")
  })

  it("renders nothing for an empty match list", () => {
    const { container } = render(<BarcodeCandidates matches={[]} />, {
      wrapper: Provider,
    })

    expect(container.querySelector('[data-testid="barcode-candidates"]')).toBeNull()
  })
})
