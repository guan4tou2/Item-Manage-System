import { describe, expect, it } from "vitest"

import { checkDigitValid } from "./barcode-check"

describe("checkDigitValid", () => {
  it("accepts correct EAN-13, UPC-A and EAN-8 codes", () => {
    expect(checkDigitValid("4710085200016")).toBe(true)
    expect(checkDigitValid("036000291452")).toBe(true)
    expect(checkDigitValid("73513537")).toBe(true)
  })

  it("flags a mistyped digit", () => {
    expect(checkDigitValid("4710018000103")).toBe(false)
    expect(checkDigitValid("4710085200017")).toBe(false)
  })

  it("does not judge other lengths or non-numeric codes", () => {
    expect(checkDigitValid("12345")).toBeNull()
    expect(checkDigitValid("ABC-123")).toBeNull()
  })
})
