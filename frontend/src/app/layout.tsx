import type { Metadata } from 'next'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import 'material-symbols/rounded.css'
import { AppProvider } from '@/components/AppProvider'
import { AppShell } from '@/components/AppShell'
import { m3Css, THEME_SCRIPT } from '@/theme/m3'
import './globals.css'

// Roboto Flex (UI) and Roboto Mono (log lines, times, ids) are bundled in src/app/fonts: no network at build or run time.
const robotoFlex = localFont({ src: './fonts/RobotoFlex-latin-wght.woff2', variable: '--font-roboto-flex', display: 'swap', weight: '100 1000' })
const robotoMono = localFont({
  src: [{ path: './fonts/RobotoMono-400.woff2', weight: '400', style: 'normal' }, { path: './fonts/RobotoMono-500.woff2', weight: '500', style: 'normal' }],
  variable: '--font-roboto-mono', display: 'swap',
})

export const metadata: Metadata = {
  title: 'IncidentIQ',
  description: 'An AI SRE that shows its proof and admits when it does not know.',
  robots: { index: false, follow: false },
}
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" className={`${robotoFlex.variable} ${robotoMono.variable}`} suppressHydrationWarning>
    <head>
      <style dangerouslySetInnerHTML={{ __html: m3Css() }} />
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
    </head>
    <body>
      <AppProvider><AppShell>{children}</AppShell></AppProvider>
    </body>
  </html>
}
