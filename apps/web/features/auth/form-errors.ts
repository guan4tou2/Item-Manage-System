"use client"

import { useTranslations } from "next-intl"
import { useCallback, useMemo } from "react"

import { parseApiError } from "@/lib/api/errors"
import { useApiFormErrors, type ApiFormErrors } from "@/lib/api/use-api-error"

type FormErrorOptions = NonNullable<Parameters<ReturnType<typeof useApiFormErrors>>[1]>

/** 伺服器用的是 email-validator；這裡只擋明顯的格式錯誤，其餘交給伺服器並顯示它的理由。 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * 送出前的檢查。只在送出時執行（打字中不報錯），訊息沿用伺服器驗證的同一組文案，
 * 兩邊擋下來時使用者看到的是同一句話。
 */
export function useFieldChecks() {
  const t = useTranslations("errors.field")
  return useMemo(
    () => ({
      required: (value: string) => (value.trim() === "" ? t("missing") : undefined),
      email: (value: string) => {
        const text = value.trim()
        if (text === "") return t("missing")
        return EMAIL_PATTERN.test(text) ? undefined : t("email")
      },
      length: (value: string, min: number, max: number) => {
        if (value === "") return t("missing")
        if (value.length < min) return t("tooShort", { min })
        if (value.length > max) return t("tooLong", { max })
        return undefined
      },
    }),
    [t],
  )
}

/** 429 的等待時間：一分鐘內寫秒數，其餘進位成分鐘；伺服器沒給 `Retry-After` 時不猜。 */
export function useThrottleMessage(): (retryAfterSeconds?: number) => string {
  const t = useTranslations("auth")
  return useCallback(
    (retryAfterSeconds) => {
      if (!retryAfterSeconds || retryAfterSeconds <= 0) return t("throttled")
      if (retryAfterSeconds < 60) return t("throttledSeconds", { seconds: retryAfterSeconds })
      return t("throttledMinutes", { minutes: Math.ceil(retryAfterSeconds / 60) })
    },
    [t],
  )
}

/**
 * `useApiFormErrors` 加上節流訊息：`errors.code.too_many_*` 沒有等待時間，
 * 登入與註冊頁改用帶秒數（或分鐘）的說法。
 */
export function useAuthFormErrors(): (error: unknown, options?: FormErrorOptions) => ApiFormErrors {
  const toFormErrors = useApiFormErrors()
  const throttle = useThrottleMessage()
  return useCallback(
    (error, options) => {
      const parsed = parseApiError(error)
      if (parsed.kind === "rateLimited") {
        return { fields: {}, form: [throttle(parsed.retryAfterSeconds)] }
      }
      return toFormErrors(error, options)
    },
    [toFormErrors, throttle],
  )
}
