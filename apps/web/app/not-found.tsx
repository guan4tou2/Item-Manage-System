import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { SiteBrand } from '@/components/common/site-brand'
import { Button } from '@/components/ui/button'

export default function NotFound() {
  const t = useTranslations('interface')
  return (
    <main className="flex min-h-dvh flex-col items-center bg-canvas px-4 pt-8 pb-10 sm:justify-center sm:py-12">
      <div className="flex w-full max-w-sm flex-col items-start gap-4">
        <SiteBrand className="mb-2 max-w-full text-lg" />
        <h1 className="text-2xl font-semibold">{t('notFound')}</h1>
        <Button asChild>
          <Link href="/">{t('backHome')}</Link>
        </Button>
      </div>
    </main>
  )
}
