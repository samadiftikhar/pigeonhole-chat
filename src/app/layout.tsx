import '@fontsource-variable/familjen-grotesk'
import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Pigeonhole',
  description: 'A group chat that keeps working without a connection.',
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#dfe7ee' },
    { media: '(prefers-color-scheme: dark)', color: '#0e1a2b' },
  ],
  interactiveWidget: 'resizes-content',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
