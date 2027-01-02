import { describe, expect, it } from "vitest"

import {
  captureCodes,
  captureReducer,
  classifyEinvoiceQr,
  EMPTY_CAPTURE,
  formatInvoiceNumber,
} from "./einvoice"
import { SPEC_HEADER, SPEC_LEFT, SPEC_RIGHT } from "./einvoice-fixtures"

describe("classifyEinvoiceQr", () => {
  it("recognises the left code by its 77 fixed characters", () => {
    expect(SPEC_HEADER).toHaveLength(77)
    expect(classifyEinvoiceQr(SPEC_LEFT)).toBe("left")
    expect(classifyEinvoiceQr(SPEC_HEADER)).toBe("left")
  })

  it("recognises the right code by its ** prefix", () => {
    expect(classifyEinvoiceQr(SPEC_RIGHT)).toBe("right")
    expect(classifyEinvoiceQr("**")).toBe("right")
  })

  it("accepts a B2B left code whose random code is four blanks", () => {
    const b2b = SPEC_HEADER.slice(0, 17) + "    " + SPEC_HEADER.slice(21)
    expect(classifyEinvoiceQr(b2b)).toBe("left")
  })

  it("tolerates a BOM and trailing newline from the scanner", () => {
    expect(classifyEinvoiceQr(`\uFEFF${SPEC_LEFT}\r\n`)).toBe("left")
  })

  it.each([
    ["empty", ""],
    ["product barcode", "4710085200016"],
    ["invoice 1D barcode", "10404UZ176908720122"],
    ["item deep link", "https://ims.example/items/a1b2c3d4-e5f6-4a7b-8c9d-0123456789ab"],
    ["76 characters", SPEC_HEADER.slice(0, 76)],
    ["no separator after the header", `${SPEC_HEADER}X`],
    ["lowercase track", `ab${SPEC_HEADER.slice(2)}`],
    ["non-hex amount", SPEC_HEADER.replace("00000154", "0000015G")],
    ["over the length limit", SPEC_LEFT + "x".repeat(5000)],
  ])("ignores %s", (_label, payload) => {
    expect(classifyEinvoiceQr(payload)).toBeNull()
  })

  it("ignores null and undefined", () => {
    expect(classifyEinvoiceQr(null)).toBeNull()
    expect(classifyEinvoiceQr(undefined)).toBeNull()
  })
})

describe("captureReducer", () => {
  const scan = (payload: string) => ({ type: "scan", payload }) as const

  it("collects both codes in either order", () => {
    const leftFirst = captureReducer(captureReducer(EMPTY_CAPTURE, scan(SPEC_LEFT)), scan(SPEC_RIGHT))
    const rightFirst = captureReducer(captureReducer(EMPTY_CAPTURE, scan(SPEC_RIGHT)), scan(SPEC_LEFT))

    expect(leftFirst).toMatchObject({ left: SPEC_LEFT, right: SPEC_RIGHT, nonce: 2 })
    expect(rightFirst).toMatchObject({ left: SPEC_LEFT, right: SPEC_RIGHT, nonce: 2 })
  })

  it("bumps the nonce when the same code is read again so scanning continues", () => {
    const once = captureReducer(EMPTY_CAPTURE, scan(SPEC_LEFT))
    const twice = captureReducer(once, scan(SPEC_LEFT))

    expect(twice.left).toBe(SPEC_LEFT)
    expect(twice.nonce).toBe(once.nonce + 1)
  })

  it("starts over when a different invoice's left code is read", () => {
    const other = `ZZ${SPEC_LEFT.slice(2)}`
    const first = captureReducer(
      captureReducer(captureReducer(EMPTY_CAPTURE, scan(SPEC_LEFT)), scan(SPEC_RIGHT)),
      { type: "skipRight" },
    )

    const next = captureReducer(first, scan(other))

    expect(next).toMatchObject({ left: other, right: null, skipRight: false })
  })

  it("ignores payloads that are not e-invoice codes", () => {
    expect(captureReducer(EMPTY_CAPTURE, scan("4710085200016"))).toBe(EMPTY_CAPTURE)
  })

  it("skips the right code and resets", () => {
    const skipped = captureReducer(captureReducer(EMPTY_CAPTURE, scan(SPEC_LEFT)), { type: "skipRight" })

    expect(skipped.skipRight).toBe(true)
    expect(captureReducer(skipped, { type: "reset" })).toBe(EMPTY_CAPTURE)
  })
})

describe("helpers", () => {
  it("builds the code list only once the left code is known", () => {
    expect(captureCodes({ left: null, right: SPEC_RIGHT })).toBeNull()
    expect(captureCodes({ left: SPEC_LEFT, right: null })).toEqual([SPEC_LEFT])
    expect(captureCodes({ left: SPEC_LEFT, right: SPEC_RIGHT })).toEqual([SPEC_LEFT, SPEC_RIGHT])
  })

  it("formats the invoice number the way it is printed", () => {
    expect(formatInvoiceNumber("AB11223344")).toBe("AB-11223344")
    expect(formatInvoiceNumber("")).toBe("")
  })
})
