import type { Viewport } from 'next'
import { Inter } from 'next/font/google'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages, getTranslations } from 'next-intl/server'

import './globals.css'
import { ServiceWorkerProvider } from '@/components/pwa/service-worker-provider'
import { Providers } from './providers'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
})

export async function generateMetadata() {
  const t = await getTranslations()
  return {
    title: t('appName'),
    description: t('landing.tagline'),
    manifest: '/manifest.webmanifest',
    applicationName: 'IMS',
    appleWebApp: {
      capable: true,
      title: 'IMS',
      statusBarStyle: 'default' as const,
    },
    icons: {
      icon: '/icons/icon-192.png',
      apple: [
        { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    },
    formatDetection: {
      telephone: false,
    },
  }
}

export const viewport: Viewport = {
  // 與 --canvas 一致；手動切換主題時由 Providers 的 ThemeColorSync 更新。
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f8fb' },
    { media: '(prefers-color-scheme: dark)', color: '#080c16' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale()
  const messages = await getMessages()

  return (
    <html lang={locale === 'zh-TW' ? 'zh-Hant-TW' : 'en'} suppressHydrationWarning>
      <body className={`${inter.variable} bg-background min-h-screen font-sans antialiased`}>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers>
            {children}
            <ServiceWorkerProvider />
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
