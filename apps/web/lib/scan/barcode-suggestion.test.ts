import { describe, expect, it } from "vitest"

import type { BarcodeLookup } from "@/lib/api/barcodes"

import {
  newItemHref,
  safeSourceUrl,
  suggestionFromLookup,
  unknownBarcodeState,
} from "./barcode-suggestion"

function result(overrides: Partial<BarcodeLookup> = {}): BarcodeLookup {
  return {
    code: "4710085200016",
    local_matches: [],
    external: null,
    external_status: "not_found",
    cached: false,
    ...overrides,
  }
}

const history = {
  name: "Soy sauce",
  description: "Kitchen",
  unit: "bottle",
  pack_size: 6,
  category_id: 3,
  merged_into: null,
}

const external = {
  source: "openfoodfacts",
  name: "Fresh milk",
  description: "Brand, 936ml",
  image_url: null,
  suggested_category_id: 7,
  source_url: "https://world.openfoodfacts.org/product/4710085200016",
}

describe("suggestionFromLookup", () => {
  it("prefers household history over an external hit", () => {
    const suggestion = suggestionFromLookup(
      result({ history, external, external_status: "ok" }),
    )
    expect(suggestion).toEqual({
      source: "history",
      name: "Soy sauce",
      description: "Kitchen",
      unit: "bottle",
      packSize: 6,
      categoryId: 3,
      mergedInto: null,
      sourceUrl: null,
    })
  })

  it("maps an external hit and keeps its source page", () => {
    expect(suggestionFromLookup(result({ external, external_status: "ok" }))).toEqual({
      source: "openfoodfacts",
      name: "Fresh milk",
      description: "Brand, 936ml",
      unit: "",
      packSize: null,
      categoryId: 7,
      mergedInto: null,
      sourceUrl: "https://world.openfoodfacts.org/product/4710085200016",
    })
  })

  it("treats a pack size of 1 as nothing to prefill", () => {
    expect(
      suggestionFromLookup(result({ history: { ...history, pack_size: 1 } }))?.packSize,
    ).toBeNull()
  })

  it("returns nothing when the barcode already matches items or has no usable name", () => {
    const match = { id: "i1", name: "Milk", quantity: 1, image_id: null, location_path: null }
    expect(suggestionFromLookup(result({ local_matches: [match], history }))).toBeNull()
    expect(suggestionFromLookup(result({ external, external_status: "unavailable" }))).toBeNull()
    expect(
      suggestionFromLookup(result({ external: { ...external, name: "" }, external_status: "ok" })),
    ).toBeNull()
    expect(suggestionFromLookup(result())).toBeNull()
  })
})

describe("unknownBarcodeState", () => {
  it.each([
    ["not_found", "not_found"],
    ["unavailable", "unavailable"],
    ["rate_limited", "rate_limited"],
    ["disabled", "disabled"],
    ["unsupported", "unsupported"],
    ["something_new", "unsupported"],
    ["ok", "unsupported"], // ok 但沒有 external：退回只帶條碼
  ])("maps %s to %s", (status, expected) => {
    expect(unknownBarcodeState(result({ external_status: status }))).toBe(expected)
  })

  it("reports history and ok when a suggestion exists", () => {
    expect(unknownBarcodeState(result({ history, external_status: "skipped" }))).toBe("history")
    expect(unknownBarcodeState(result({ external, external_status: "ok" }))).toBe("ok")
  })
})

describe("safeSourceUrl", () => {
  it("accepts only https pages on known hosts", () => {
    expect(safeSourceUrl("https://openlibrary.org/isbn/9780306406157")).toBe(
      "https://openlibrary.org/isbn/9780306406157",
    )
    for (const bad of [
      "http://world.openfoodfacts.org/product/1",
      "https://world.openfoodfacts.org.evil.test/product/1",
      "javascript:alert(1)",
      "not a url",
      "",
      null,
      undefined,
    ]) {
      expect(safeSourceUrl(bad)).toBeNull()
    }
  })
})

describe("newItemHref", () => {
  it("encodes the barcode", () => {
    expect(newItemHref("AB 12/3")).toBe("/items/new?barcode=AB%2012%2F3")
  })
})
