import type { NextConfig } from 'next'

export const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
]

// The FastAPI address (INCIDENTIQ_API_URL) is read at request time by src/server/backend-proxy.ts, not here,
// so one build can run against different backends. It is never exposed to the browser.
const config: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: ['127.0.0.1'],
  async headers() { return [{ source: '/:path*', headers: securityHeaders }] },
}

export default config
