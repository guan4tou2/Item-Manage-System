import { fireEvent, render, screen, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import type { BarcodeLookup } from "@/lib/api/barcodes"
import enMessages from "@/messages/en.json"
import zhMessages from "@/messages/zh-TW.json"

import { BarcodeUnknownCard } from "./barcode-unknown-card"

const CODE = "4710085200016"
const CREATE_HREF = `/items/new?barcode=${CODE}`

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
)

function result(overrides: Partial<BarcodeLookup>): BarcodeLookup {
  return {
    code: CODE,
    local_matches: [],
    external: null,
    external_status: "not_found",
    cached: false,
    ...overrides,
  }
}

const offHit = () =>
  result({
    external_status: "ok",
    external: {
      source: "openfoodfacts",
      name: "Fresh milk",
      description: "Brand, Dairy, 936ml",
      image_url: "https://images.openfoodfacts.org/images/products/milk.jpg",
      suggested_category_id: null,
      source_url: `https://world.openfoodfacts.org/product/${CODE}`,
    },
  })

afterEach(() => {
  useAuthStore.setState({ accessToken: null, user: null })
})

describe("BarcodeUnknownCard: suggestions", () => {
  it("shows an Open Food Facts hit with source, ODbL attribution and a create entry", () => {
    const { container } = render(<BarcodeUnknownCard result={offHit()} onRetry={vi.fn()} />, {
      wrapper: Provider,
    })

    expect(screen.getByTestId("barcode-external-card")).toHaveAttribute("data-state", "ok")
    expect(screen.getByTestId("barcode-external-source")).toHaveTextContent(
      "Source: Open Food Facts",
    )
    expect(screen.getByTestId("barcode-attribution")).toHaveTextContent(
      "Data from Open Food Facts, made available under the Open Database License.",
    )
    const licence = screen.getByRole("link", { name: "Licence" })
    expect(licence).toHaveAttribute("href", "https://opendatacommons.org/licenses/odbl/1-0/")
    expect(licence).toHaveAttribute("rel", "noopener noreferrer")
    expect(screen.getByRole("link", { name: "View source page" })).toHaveAttribute(
      "href",
      `https://world.openfoodfacts.org/product/${CODE}`,
    )
    expect(screen.getByText("Fresh milk")).toBeInTheDocument()
    expect(screen.getByText("Brand, Dairy, 936ml")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Create new item" })).toHaveAttribute(
      "href",
      CREATE_HREF,
    )
    // 條碼本身看得到，建立時會帶過去
    expect(screen.getByTestId("barcode-unknown-code")).toHaveTextContent(CODE)
    // 不向第三方載入圖片
    expect(container.querySelector("img")).toBeNull()
  })

  it("labels Open Library hits without the ODbL line", () => {
    render(
      <BarcodeUnknownCard
        result={result({
          code: "9780306406157",
          external_status: "ok",
          external: {
            source: "openlibrary",
            name: "Clean Code",
            description: "作者：Robert C. Martin",
            image_url: null,
            suggested_category_id: null,
            source_url: "https://evil.test/isbn/9780306406157",
          },
        })}
        onRetry={vi.fn()}
      />,
      { wrapper: Provider },
    )

    expect(screen.getByTestId("barcode-external-source")).toHaveTextContent("Source: Open Library")
    expect(screen.getByTestId("barcode-attribution")).toHaveTextContent("Data from Open Library.")
    expect(screen.queryByRole("link", { name: "Licence" })).toBeNull()
    // 不在白名單的來源頁不產生連結
    expect(screen.queryByRole("link", { name: "View source page" })).toBeNull()
  })

  it("shows household history for a previously recorded barcode", () => {
    render(
      <BarcodeUnknownCard
        result={result({
          external_status: "skipped",
          history: {
            name: "Soy sauce",
            description: "",
            unit: "bottle",
            pack_size: 1,
            category_id: null,
            merged_into: null,
          },
        })}
        onRetry={vi.fn()}
      />,
      { wrapper: Provider },
    )

    expect(screen.getByTestId("barcode-external-card")).toHaveAttribute("data-state", "history")
    expect(screen.getByTestId("barcode-external-source")).toHaveTextContent(
      "Source: Household history",
    )
    expect(screen.queryByTestId("barcode-attribution")).toBeNull()
    expect(
      screen.getByText("You recorded an item with this barcode before. You can reuse its details."),
    ).toBeInTheDocument()
    expect(screen.getByText("Soy sauce")).toBeInTheDocument()
    expect(screen.getByText("Unit: bottle")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Create new item" })).toHaveAttribute(
      "href",
      CREATE_HREF,
    )
  })

  it("points to the item a merged barcode now belongs to", () => {
    render(
      <BarcodeUnknownCard
        result={result({
          external_status: "skipped",
          history: {
            name: "Soy sauce",
            description: "",
            unit: "",
            pack_size: 1,
            category_id: null,
            merged_into: { id: "item-9", name: "Soy sauce" },
          },
        })}
        onRetry={vi.fn()}
      />,
      { wrapper: Provider },
    )

    expect(
      screen.getByText("The item with this barcode was merged into “Soy sauce”."),
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open “Soy sauce”" })).toHaveAttribute(
      "href",
      "/items/item-9",
    )
    expect(screen.getByRole("link", { name: "Create new item" })).toBeInTheDocument()
  })

  it("lists existing items with the same name or alias", () => {
    render(
      <BarcodeUnknownCard
        result={{
          ...offHit(),
          name_matches: [
            { id: "item-1", name: "Milk", quantity: 2, image_id: null, location_path: "1F / Fridge" },
            { id: "item-2", name: "Milk (spare)", quantity: 1, image_id: null, location_path: null },
          ],
        }}
        onRetry={vi.fn()}
      />,
      { wrapper: Provider },
    )

    const list = within(screen.getByTestId("barcode-name-matches"))
    expect(list.getByText("Items with the same name already exist")).toBeInTheDocument()
    expect(list.getByRole("link", { name: /Milk \(spare\)/ })).toHaveAttribute(
      "href",
      "/items/item-2",
    )
    expect(list.getByText("1F / Fridge")).toBeInTheDocument()
  })
})

describe("BarcodeUnknownCard: no suggestion", () => {
  it("is honest about partial Taiwan coverage when nothing is found", () => {
    render(<BarcodeUnknownCard result={result({})} onRetry={vi.fn()} />, { wrapper: Provider })

    expect(
      screen.getByText(
        "No public record for this barcode. Open Food Facts covers only part of the products sold in Taiwan, so misses are common.",
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Create new item" })).toHaveAttribute(
      "href",
      CREATE_HREF,
    )
    expect(screen.getByTestId("barcode-unknown-code")).toHaveTextContent(CODE)
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it.each([
    ["unavailable", "The external database is unreachable right now. The barcode is kept."],
    ["rate_limited", "External lookups have reached the limit. Try again later. The barcode is kept."],
  ])("offers retry for %s and still lets the user create", (status, copy) => {
    const onRetry = vi.fn()
    render(
      <BarcodeUnknownCard result={result({ external_status: status })} onRetry={onRetry} />,
      { wrapper: Provider },
    )

    expect(screen.getByText(copy)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("link", { name: "Create new item" })).toBeInTheDocument()
  })

  it("points out a wrong check digit instead of blaming the database (RO-37)", () => {
    render(
      <BarcodeUnknownCard
        result={{ ...result({ external_status: "unsupported" }), code: "4710018000103" }}
        onRetry={vi.fn()}
      />,
      { wrapper: Provider },
    )

    expect(screen.getByTestId("barcode-check-digit")).toHaveTextContent(
      "The check digit does not match. One digit may be mistyped.",
    )
  })

  it("says in one plain line that external lookup is turned off", () => {
    render(
      <BarcodeUnknownCard result={result({ external_status: "disabled" })} onRetry={vi.fn()} />,
      { wrapper: Provider },
    )

    expect(
      screen.getByText("External product lookup is turned off. The barcode is kept."),
    ).toBeInTheDocument()
    // 一行就夠：不再解釋伺服器設定
    expect(screen.getByTestId("barcode-external-card").querySelectorAll("p")).toHaveLength(2)
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    expect(screen.getByRole("link", { name: "Create new item" })).toBeInTheDocument()
  })

  it("falls back to barcode-only creation for unsupported or unknown statuses", () => {
    render(
      <BarcodeUnknownCard
        result={result({ code: "ABC-123", external_status: "unsupported" })}
        onRetry={vi.fn()}
      />,
      { wrapper: Provider },
    )

    expect(
      screen.getByText(
        "No public database covers this barcode. It may be an in-store or custom code.",
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Create new item" })).toHaveAttribute(
      "href",
      "/items/new?barcode=ABC-123",
    )
  })

  it("renders Traditional Chinese copy", () => {
    render(
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <BarcodeUnknownCard result={result({})} onRetry={vi.fn()} />
      </NextIntlClientProvider>,
    )

    expect(screen.getByText(/Open Food Facts對台灣商品的收錄還不完整/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "建立新物品" })).toBeInTheDocument()
  })
})

describe("BarcodeUnknownCard read-only viewer (Phase 30)", () => {
  it("keeps the information but hides every create entry for viewers", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "viewer-1", is_read_only: true } as never,
    })
    const { rerender } = render(<BarcodeUnknownCard result={offHit()} onRetry={vi.fn()} />, {
      wrapper: Provider,
    })
    expect(screen.getByText("Fresh milk")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Create new item" })).toBeNull()

    rerender(<BarcodeUnknownCard result={result({})} onRetry={vi.fn()} />)
    expect(screen.getByText(/No public record for this barcode/)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Create new item" })).toBeNull()
  })

  it("keeps the create entry for writers", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "writer-1", is_read_only: false } as never,
    })
    render(<BarcodeUnknownCard result={offHit()} onRetry={vi.fn()} />, { wrapper: Provider })
    expect(screen.getByRole("link", { name: "Create new item" })).toBeInTheDocument()
  })
})
