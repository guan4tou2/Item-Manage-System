import { renderHook } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import type { ReactNode } from "react"
import { describe, expect, it } from "vitest"

import messages from "@/messages/zh-TW.json"

import { ApiError, NetworkError, TimeoutError } from "./client"
import { useApiErrorMessage, useApiFormErrors } from "./use-api-error"

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="zh-TW" messages={messages}>
    {children}
  </NextIntlClientProvider>
)

const errors = messages.errors

describe("useApiErrorMessage", () => {
  const describeError = () => renderHook(() => useApiErrorMessage(), { wrapper }).result.current

  it("maps known detail codes to specific messages", () => {
    const describe_ = describeError()
    expect(describe_(new ApiError(409, { detail: "email already registered" }))).toBe(
      errors.code.email_already_registered,
    )
    expect(describe_(new ApiError(400, { detail: "invite_invalid" }))).toBe(errors.code.invite_invalid)
  })

  it("tells the user how long to wait when throttled", () => {
    const text = describeError()(new ApiError(429, { detail: "unmapped throttle" }, 42))
    expect(text).toContain("42")
  })

  it("separates connection problems from server answers", () => {
    const describe_ = describeError()
    expect(describe_(new TimeoutError(1000))).toBe(errors.timeout)
    expect(describe_(new NetworkError(null))).toBe(errors.network)
    expect(describe_(new ApiError(403, { detail: "forbidden" }))).toBe(errors.forbidden)
  })

  it("prefers the page fallback for unmapped failures", () => {
    const describe_ = describeError()
    expect(describe_(new ApiError(500, null), "無法儲存物品。")).toBe("無法儲存物品。")
    expect(describe_(new ApiError(500, null))).toBe(errors.server)
  })
})

describe("rate limits", () => {
  const describeError = () => renderHook(() => useApiErrorMessage(), { wrapper }).result.current

  it("prefers the wait time over the mapped code sentence when the server sends Retry-After", () => {
    const text = describeError()(new ApiError(429, { detail: "too many login attempts" }, 42))
    expect(text).toBe("嘗試次數過多，請在42秒後再試。")
  })

  it("rounds a long wait up to minutes", () => {
    const text = describeError()(new ApiError(429, { detail: "too many login attempts" }, 840))
    expect(text).toBe("嘗試次數過多，請在14分鐘後再試。")
  })

  it("uses the mapped code sentence without Retry-After", () => {
    const text = describeError()(new ApiError(429, { detail: "too many login attempts" }))
    expect(text).toBe(messages.errors.code.too_many_login_attempts)
  })
})

describe("useApiFormErrors", () => {
  const toFormErrors = () => renderHook(() => useApiFormErrors(), { wrapper }).result.current

  it("puts 422 issues under their fields with translated messages", () => {
    const result = toFormErrors()(
      new ApiError(422, {
        detail: [
          {
            type: "value_error",
            loc: ["body", "email"],
            msg: "value is not a valid email address: The part after the @-sign is a special-use or reserved name that cannot be used with email.",
          },
          { type: "string_too_short", loc: ["body", "password"], msg: "too short", ctx: { min_length: 8 } },
          { type: "missing", loc: ["body", "username"], msg: "Field required" },
        ],
      }),
      { fields: ["email", "password", "username"] },
    )
    expect(result.fields.email).toBe(errors.field.emailReservedDomain)
    expect(result.fields.password).toContain("8")
    expect(result.fields.username).toBe(errors.field.missing)
    expect(result.form).toEqual([])
  })

  it("keeps issues for unknown fields at form level and honours aliases", () => {
    const result = toFormErrors()(
      new ApiError(422, {
        detail: [
          { type: "missing", loc: ["body", "invite_token"], msg: "Field required" },
          { type: "int_parsing", loc: ["body", "hidden"], msg: "bad" },
        ],
      }),
      { fields: ["invite"], aliases: { invite_token: "invite" } },
    )
    expect(result.fields).toEqual({ invite: errors.field.missing })
    expect(result.form).toEqual([errors.field.integer])
  })

  it("routes a known conflict code to its field", () => {
    const result = toFormErrors()(new ApiError(409, { detail: "username already taken" }), {
      codes: { "username already taken": "username" },
    })
    expect(result.fields.username).toBe(errors.code.username_already_taken)
    expect(result.form).toEqual([])
  })

  it("always returns a form-level message when nothing maps to a field", () => {
    const result = toFormErrors()(new NetworkError(null))
    expect(result.fields).toEqual({})
    expect(result.form).toEqual([errors.network])
  })
})
