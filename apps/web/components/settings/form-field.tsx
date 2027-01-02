'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

type FieldProps = Omit<ComponentPropsWithoutRef<typeof Input>, 'id'> & {
  id: string
  label: ReactNode
  /** 行內錯誤；有值時欄位標為 `aria-invalid` 並以 `aria-describedby` 關聯。 */
  error?: string | null
  /** 只放使用者可能填錯的限制（長度、格式），不重述標籤。 */
  hint?: ReactNode
}

function describedBy(id: string, error?: string | null, hint?: ReactNode) {
  return [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined
}

function FieldMessages({ id, error, hint }: Pick<FieldProps, 'id' | 'error' | 'hint'>) {
  return (
    <>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}

/** 設定表單的文字欄位：常駐標籤、行內錯誤、格式提示（DESIGN.md §7.2 表單細則）。 */
export function TextField({ id, label, error, hint, className, ...props }: FieldProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className={cn(error && 'border-destructive', className)}
        {...props}
      />
      <FieldMessages id={id} error={error} hint={hint} />
    </div>
  )
}

/** 密碼欄位：可切換顯示，允許貼上與密碼管理器（FORM-08）。 */
export function PasswordField({ id, label, error, hint, className, ...props }: FieldProps) {
  const t = useTranslations('settings.password')
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type={visible ? 'text' : 'password'}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error, hint)}
          className={cn('pr-12', error && 'border-destructive', className)}
          {...props}
        />
        <button
          type="button"
          aria-pressed={visible}
          aria-label={t(visible ? 'hide' : 'show')}
          onClick={() => setVisible((value) => !value)}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon aria-hidden className="size-4" />
        </button>
      </div>
      <FieldMessages id={id} error={error} hint={hint} />
    </div>
  )
}

/** 送出失敗後把焦點帶到第一個有錯的欄位（FORM-03）。 */
export function focusFirstInvalid(ids: readonly string[], errors: Record<string, string | null | undefined>) {
  const first = ids.find((id) => errors[id])
  if (first) requestAnimationFrame(() => document.getElementById(first)?.focus())
}
