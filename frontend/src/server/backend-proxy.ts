import 'server-only'

/**
 * Server-side proxy from the Next.js origin to the FastAPI backend.
 *
 * - The backend address comes from INCIDENTIQ_API_URL at request time and never reaches browser code.
 * - Only GET and POST are forwarded, only to /api/* and /health (see the route handlers that call this).
 * - Only content-type, accept and x-judge-code are forwarded: no cookies, no Authorization, no client-supplied host or forwarding headers.
 * - Redirects are not followed and the backend's response headers are reduced to content-type.
 */

export function resolveApiOrigin(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.INCIDENTIQ_API_URL ?? 'http://127.0.0.1:8000').trim().replace(/\/+$/, '')
  let url: URL
  try { url = new URL(raw) } catch { throw new Error(`INCIDENTIQ_API_URL is not a valid URL: ${raw}`) }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('INCIDENTIQ_API_URL must use http or https')
  if (url.username || url.password) throw new Error('INCIDENTIQ_API_URL must not contain credentials')
  return url.origin
}

export const PROXY_TIMEOUT_MS = 60_000
/** Event streams of orchestrator runs stay open for the length of a run. */
export const STREAM_TIMEOUT_MS = 30 * 60_000
const OFF = new Set(['', 'off', '0', 'false', 'no'])
const ON = new Set(['on', '1', 'true', 'yes'])

/** Same fail-closed rule as the backend: any value other than an explicit off enables read-only mode. */
export function readOnly(env: Record<string, string | undefined> = process.env): boolean {
  if (ON.has((env.INCIDENTIQ_PUBLIC_DEMO ?? '').trim().toLowerCase())) return true
  return !OFF.has((env.INCIDENTIQ_READ_ONLY ?? 'off').trim().toLowerCase())
}

export function maxBodyBytes(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.INCIDENTIQ_MAX_BODY_BYTES ?? 3 * 1024 * 1024)
  return Number.isFinite(n) && n >= 1024 ? n : 3 * 1024 * 1024
}
/** x-judge-code is the shared code of a judge-mode instance; the backend checks it, this proxy only passes it on. */
const FORWARDED_REQUEST_HEADERS = ['content-type', 'accept', 'x-judge-code']

/** Build the backend path for an /api/* request. Rejects traversal and empty segments. */
export function apiPathFromSegments(segments: string[] | undefined): string | null {
  if (!segments || segments.length === 0) return null
  const decoded: string[] = []
  for (const raw of segments) {
    let segment: string
    try { segment = decodeURIComponent(raw) } catch { return null }
    if (!segment || segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\') || segment.includes('\0')) return null
    decoded.push(segment)
  }
  return '/api/' + decoded.map(encodeURIComponent).join('/')
}

export async function forward(request: Request, backendPath: string, fetchImpl: typeof fetch = fetch): Promise<Response> {
  let origin: string
  try { origin = resolveApiOrigin() } catch (e) {
    return Response.json({ detail: e instanceof Error ? e.message : 'Invalid backend configuration' }, { status: 500 })
  }
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST') return Response.json({ detail: 'Method not allowed' }, { status: 405, headers: { Allow: 'GET, POST' } })
  if (method === 'POST') {
    if (readOnly()) return Response.json({ detail: 'This IncidentIQ instance is read-only (public demo). Changes are disabled.' }, { status: 403 })
    const declared = Number(request.headers.get('content-length') ?? '0')
    if (!Number.isFinite(declared) || declared > maxBodyBytes()) return Response.json({ detail: `Request body exceeds ${maxBodyBytes()} bytes` }, { status: 413 })
  }
  const headers = new Headers()
  for (const name of FORWARDED_REQUEST_HEADERS) { const v = request.headers.get(name); if (v) headers.set(name, v) }
  const init: RequestInit & { duplex?: 'half' } = { method, headers, redirect: 'manual', signal: AbortSignal.timeout(backendPath.endsWith('/events') ? STREAM_TIMEOUT_MS : PROXY_TIMEOUT_MS), cache: 'no-store' }
  if (method === 'POST') { init.body = request.body; init.duplex = 'half' }
  const search = new URL(request.url).search
  try {
    const upstream = await fetchImpl(`${origin}${backendPath}${search}`, init)
    const out = new Headers()
    const type = upstream.headers.get('content-type')
    if (type) out.set('content-type', type)
    out.set('cache-control', 'no-store')
    return new Response(upstream.body, { status: upstream.status, headers: out })
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    return Response.json({ detail: timedOut ? 'The backend API timed out' : 'The backend API is unreachable' }, { status: timedOut ? 504 : 502 })
  }
}
