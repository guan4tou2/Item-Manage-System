'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'

type Props = {
  code: string
  expiresAt: string
  /** 要在 LINE 傳送的完整文字（群組需要加上 /綁定 前綴）。 */
  message: string
  hint: string
}

/** 綁定碼只在產生當下顯示一次；離開頁面後需重新產生。 */
export function BindingCodeDisplay({ code, expiresAt, message, hint }: Props) {
  const t = useTranslations('lineBot.code')
  const format = useFormatter()

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message)
      toast.success(t('copied'))
    } catch {
      toast.error(t('copyFailed'))
    }
  }

  return (
    <div className="bg-muted/40 space-y-2 rounded-md border p-3" aria-live="polite">
      <p className="text-muted-foreground text-xs">{t('label')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <output className="font-mono text-2xl font-semibold tracking-widest tabular-nums">
          {code}
        </output>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
          {t('copy')}
        </Button>
      </div>
      <p className="text-sm">{hint}</p>
      <p className="text-muted-foreground text-xs">
        {t('expires', {
          time: format.dateTime(new Date(expiresAt), { hour: '2-digit', minute: '2-digit' }),
        })}
      </p>
    </div>
  )
}
