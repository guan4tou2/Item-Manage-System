import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { SiteBrand } from '@/components/common/site-brand'
import { Button } from '@/components/ui/button'

export default function NotFound() {
  const t = useTranslations('interface')
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-canvas p-5 text-center">
      <SiteBrand />
      <h1 className="text-2xl font-semibold">{t('notFound')}</h1>
      <Button asChild>
        <Link href="/">{t('backHome')}</Link>
      </Button>
    </main>
  )
}
