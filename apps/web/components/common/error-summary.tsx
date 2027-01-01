'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'

export interface SummaryError {
  /** 錯誤訊息（已翻譯）。 */
  message: string
  /** 欄位的顯示名稱；有給時顯示為「名稱：訊息」。 */
  label?: string
  /** 對應輸入元件的 id；有給時訊息是可點的連結，點了會聚焦該欄位。 */
  fieldId?: string
}

/**
 * 長表單送出失敗時放在表單頂端的錯誤摘要（DESIGN.md §7.2 表單細則）。
 * 出現時自動取得焦點並由輔助科技唸出；欄位旁仍要有各自的行內錯誤。
 *
 * ```tsx
 * <ErrorSummary errors={[{ label: t('name'), message: t('required'), fieldId: 'item-name' }]} />
 * ```
 */
export function ErrorSummary({ errors, title }: { errors: SummaryError[]; title?: string }) {
  const t = useTranslations('errors')
  const ref = useRef<HTMLDivElement>(null)
  const signature = errors.map((error) => `${error.fieldId ?? ''}:${error.message}`).join('|')

  useEffect(() => {
    if (signature) ref.current?.focus()
  }, [signature])

  if (errors.length === 0) return null
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="rounded-md border border-destructive p-3 text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <p className="font-semibold">{title ?? t('summaryTitle', { count: errors.length })}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {errors.map((error, index) => {
          const text = error.label ? t('summaryItem', { label: error.label, message: error.message }) : error.message
          return (
            <li key={`${error.fieldId ?? index}-${error.message}`}>
              {error.fieldId ? (
                <a
                  href={`#${error.fieldId}`}
                  className="text-destructive underline underline-offset-2"
                  onClick={(event) => {
                    const field = document.getElementById(error.fieldId!)
                    if (!field) return
                    event.preventDefault()
                    field.focus()
                  }}
                >
                  {text}
                </a>
              ) : (
                <span className="text-destructive">{text}</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
