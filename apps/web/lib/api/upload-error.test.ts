import { describe, expect, it } from "vitest"

import { formatBytes, mimeLabel, uploadRejection } from "./upload-error"

describe("uploadRejection", () => {
  it("reads the limit and the allowed types from the error object", () => {
    expect(uploadRejection({ status: 413, body: { detail: { code: "file_too_large", max_bytes: 10485760 } } }))
      .toEqual({ kind: "too_large", maxBytes: 10485760 })
    expect(uploadRejection({ status: 415, body: { detail: { code: "unsupported_media_type", allowed: ["image/png", 3] } } }))
      .toEqual({ kind: "type", allowed: ["image/png"] })
    expect(uploadRejection({ status: 400, body: { detail: { code: "empty_file" } } })).toEqual({ kind: "empty" })
  })

  it("treats a bare 413 as too large with an unknown limit, and ignores other failures", () => {
    expect(uploadRejection({ status: 413, body: null })).toEqual({ kind: "too_large", maxBytes: null })
    expect(uploadRejection({ status: 500, body: { detail: "boom" } })).toBeNull()
    expect(uploadRejection(new TypeError("network"))).toBeNull()
  })
})

describe("formatBytes and mimeLabel", () => {
  it("writes sizes without a space before the unit", () => {
    expect(formatBytes(10485760)).toBe("10MB")
    expect(formatBytes(1572864)).toBe("1.5MB")
    expect(formatBytes(2048)).toBe("2KB")
  })

  it("names common types and falls back to the subtype", () => {
    expect(mimeLabel("image/jpeg")).toBe("JPEG")
    expect(mimeLabel("image/heic")).toBe("HEIC")
  })
})
