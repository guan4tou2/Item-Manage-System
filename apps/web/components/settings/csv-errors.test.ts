import { describe, expect, it } from "vitest"

import { classifyCsvError } from "./csv-errors"

describe("classifyCsvError", () => {
  it("recognises today's raw server reasons", () => {
    expect(classifyCsvError({ row: 3, reason: "name is required" })).toMatchObject({ kind: "nameRequired", fileLevel: false })
    expect(
      classifyCsvError({ row: 4, reason: "invalid literal for int() with base 10: 'abc'" }),
    ).toMatchObject({ kind: "integer", value: "abc" })
    expect(
      classifyCsvError({ row: 5, reason: "currency mismatch: row uses USD but account currency is TWD" }),
    ).toMatchObject({ kind: "currency", value: "USD", expected: "TWD" })
    expect(classifyCsvError({ row: 6, reason: "min_quantity must be >= 0" })).toMatchObject({
      kind: "negative",
      field: "min_quantity",
    })
    expect(
      classifyCsvError({ row: 7, reason: "cost must be a number >= 0 with at most 2 decimals" }),
    ).toMatchObject({ kind: "cost", field: "cost" })
  })

  it("treats encoding and header problems as file-level", () => {
    expect(classifyCsvError({ row: 0, reason: "file not utf-8: 'utf-8' codec can't decode" })).toMatchObject({
      kind: "encoding",
      fileLevel: true,
    })
    expect(classifyCsvError({ row: 1, reason: "required column 'name' missing" })).toMatchObject({
      kind: "missingNameColumn",
      fileLevel: true,
    })
  })

  it("prefers structured field and code when the server sends them", () => {
    expect(classifyCsvError({ row: 2, field: "name", code: "required" })).toMatchObject({ kind: "nameRequired" })
    expect(classifyCsvError({ row: 2, field: "quantity", code: "invalid_integer" })).toMatchObject({
      kind: "integer",
      field: "quantity",
    })
    expect(classifyCsvError({ row: 2, field: "cost", code: "invalid_number" })).toMatchObject({ kind: "cost" })
    expect(classifyCsvError({ row: 2, field: "currency", code: "currency_mismatch" })).toMatchObject({ kind: "currency" })
    expect(classifyCsvError({ row: 0, code: "not_utf8" })).toMatchObject({ kind: "encoding", fileLevel: true })
  })

  it("never passes unknown server text through", () => {
    expect(classifyCsvError({ row: 9, reason: "Traceback (most recent call last)" })).toEqual({
      kind: "generic",
      field: null,
      fileLevel: false,
    })
    expect(classifyCsvError({ row: 9, field: "barcode", code: "something_new" })).toMatchObject({
      kind: "generic",
      field: "barcode",
    })
  })
})
