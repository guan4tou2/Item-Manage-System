'use client'
import { Volume2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

export function ReadAloud({ text }: { text: string }) {
  const locale = useLocale()
  const t = useTranslations('living')
  const current = useRef<SpeechSynthesisUtterance | null>(null)
  useEffect(
    () => () => {
      if (current.current && window.speechSynthesis) {
        current.current = null
        window.speechSynthesis.cancel()
      }
    },
    [],
  )
  function speak() {
    try {
      if (!window.speechSynthesis) throw Error()
      const voice = new SpeechSynthesisUtterance(text)
      voice.lang = locale === 'en' ? 'en-US' : locale
      voice.rate = 0.9
      voice.onerror = () => {
        if (current.current === voice) toast.error(t('noSpeak'))
      }
      voice.onend = () => {
        if (current.current === voice) current.current = null
      }
      current.current = voice
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(voice)
    } catch {
      toast.error(t('noSpeak'))
    }
  }
  return (
    <Button variant="ghost" onClick={speak} aria-label={t('listenItem')}>
      <Volume2 aria-hidden />
      {t('readVoice')}
    </Button>
  )
}
