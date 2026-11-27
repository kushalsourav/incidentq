import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AppProvider } from '@/components/AppProvider'
import { AppShell } from '@/components/AppShell'
import './globals.css'

export const metadata: Metadata = {
  title: 'IncidentIQ',
  description: 'Evidence-grounded incident investigation with independent evaluation. Local development build.',
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en">
    <body>
      <AppProvider><AppShell>{children}</AppShell></AppProvider>
    </body>
  </html>
}
