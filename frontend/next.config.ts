import type { NextConfig } from 'next'
export const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
]
// Old addresses keep working: each one points at the page that replaced it. They are redirects here, not route folders, so no route can conflict with another.
export const oldRoutes = [
  { source: '/case/:id', destination: '/incidents/:id' },
  { source: '/cases', destination: '/incidents' },
  { source: '/detection/:id', destination: '/incidents/:id' },
  { source: '/xray/:id', destination: '/incidents/:id' },
  { source: '/graph/:id', destination: '/incidents/:id' },
  { source: '/investigate/:id/:rest*', destination: '/incidents/:id' },
  { source: '/evaluation/:id/:rest*', destination: '/incidents/:id' },
  { source: '/improvements', destination: '/agent' },
  { source: '/sources', destination: '/agent' },
  { source: '/notifications', destination: '/agent' },
  { source: '/benchmarks', destination: '/agent#track-record' },
  { source: '/about', destination: '/how-it-works' },
  { source: '/lab', destination: '/how-it-works' },
  { source: '/live', destination: '/' },
]
// The FastAPI address (INCIDENTIQ_API_URL) is read at request time by src/server/backend-proxy.ts, not here,
// so one build can run against different backends. It is never exposed to the browser.
const config: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: ['127.0.0.1'],
  async headers() { return [{ source: '/:path*', headers: securityHeaders }] },
  async redirects() { return oldRoutes.map(r => ({ ...r, permanent: false })) },
}
export default config
