import type { Metadata } from 'next'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import { AppProvider } from '@/components/AppProvider'
import { AppShell } from '@/components/AppShell'
import { Backdrop } from '@/components/ui/Backdrop'
import './globals.css'

// Fonts are bundled from npm packages (no network at build or run time): Geist (UI), Geist Mono (data), Instrument Serif (display).
const instrument = localFont({
  src: [
    { path: '../../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2', weight: '400', style: 'italic' },
  ],
  variable: '--font-instrument', display: 'swap',
})

export const metadata: Metadata = {
  title: 'IncidentIQ',
  description: 'An AI SRE that shows its proof and admits when it does not know.',
  robots: { index: false, follow: false },
}
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} ${instrument.variable}`}>
    <body>
      <Backdrop />
      <AppProvider><AppShell>{children}</AppShell></AppProvider>
    </body>
  </html>
}
