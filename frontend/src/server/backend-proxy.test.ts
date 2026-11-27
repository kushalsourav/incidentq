import { describe, expect, it, vi } from 'vitest'
import { apiPathFromSegments, forward, PROXY_TIMEOUT_MS } from './backend-proxy'

const req = (url: string, init?: RequestInit) => new Request(`http://localhost:3000${url}`, init)

describe('apiPathFromSegments', () => {
  it('builds an /api path and re-encodes segments', () => {
    expect(apiPathFromSegments(['incidents', 'sample_checkout', 'evidence'])).toBe('/api/incidents/sample_checkout/evidence')
    expect(apiPathFromSegments(['incidents', 'a%20b'])).toBe('/api/incidents/a%20b')
  })
  it.each([[undefined], [[]], [['..', 'docs']], [['.']], [['a', '']], [['a%2Fb']], [['a%2e%2e%2fb']], [['%00']], [['%E0%A4%A']], [['a\\b']]])('rejects %j', segments => {
    expect(apiPathFromSegments(segments as string[] | undefined)).toBeNull()
  })
})

describe('forward', () => {
  const ok = () => vi.fn(async () => new Response('{"ok":true}', { status: 202, headers: { 'content-type': 'application/json', 'set-cookie': 'x=1', server: 'uvicorn', 'x-secret': 'y' } }))

  it('forwards only safe request headers and strips response headers other than content-type', async () => {
    const f = ok()
    const res = await forward(req('/api/incidents?query=a%20b', { headers: { cookie: 'session=1', authorization: 'Bearer t', host: 'evil', 'x-forwarded-for': '1.1.1.1', 'content-type': 'application/json', accept: 'application/json' } }), '/api/incidents', f as unknown as typeof fetch)
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:8000/api/incidents?query=a%20b')
    expect([...(init.headers as Headers).keys()].sort()).toEqual(['accept', 'content-type'])
    expect(init.redirect).toBe('manual')
    expect(res.status).toBe(202)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(res.headers.get('server')).toBeNull()
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ ok: true })
  })

  it('passes POST bodies through (streamed) and uses the runtime INCIDENTIQ_API_URL', async () => {
    vi.stubEnv('INCIDENTIQ_API_URL', 'http://backend.internal:9100')
    const f = ok()
    await forward(req('/api/incidents/upload', { method: 'POST', body: 'payload', headers: { 'content-type': 'text/plain' } }), '/api/incidents/upload', f as unknown as typeof fetch)
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit & { duplex?: string }]
    expect(url).toBe('http://backend.internal:9100/api/incidents/upload')
    expect(init.method).toBe('POST')
    expect(init.duplex).toBe('half')
    expect(init.body).toBeTruthy()
    vi.unstubAllEnvs()
  })

  it.each(['PUT', 'DELETE', 'PATCH'])('rejects %s without calling the backend', async method => {
    const f = ok()
    const res = await forward(req('/api/incidents', { method }), '/api/incidents', f as unknown as typeof fetch)
    expect(res.status).toBe(405)
    expect(f).not.toHaveBeenCalled()
  })

  it('maps backend failures to truthful gateway errors', async () => {
    const down = vi.fn(async () => { throw new TypeError('fetch failed ECONNREFUSED 127.0.0.1:8000') })
    const r1 = await forward(req('/health'), '/health', down as unknown as typeof fetch)
    expect(r1.status).toBe(502)
    expect(JSON.stringify(await r1.json())).not.toMatch(/127\.0\.0\.1|ECONNREFUSED/)  // internal address is not leaked
    const slow = vi.fn(async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }) })
    expect((await forward(req('/health'), '/health', slow as unknown as typeof fetch)).status).toBe(504)
  })

  it('reports invalid backend configuration as a 500 without calling fetch', async () => {
    vi.stubEnv('INCIDENTIQ_API_URL', 'ftp://nope')
    const f = ok()
    expect((await forward(req('/health'), '/health', f as unknown as typeof fetch)).status).toBe(500)
    expect(f).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('has a bounded timeout', () => { expect(PROXY_TIMEOUT_MS).toBeLessThanOrEqual(120_000) })
})
