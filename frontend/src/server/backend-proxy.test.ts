import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { apiPathFromSegments, forward, maxBodyBytes, PROXY_TIMEOUT_MS, readOnly } from './backend-proxy'

const _limitDefault = maxBodyBytes({})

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

  it('has a bounded timeout and a default 3 MiB body limit', () => { expect(PROXY_TIMEOUT_MS).toBeLessThanOrEqual(120_000); expect(_limitDefault).toBe(3 * 1024 * 1024) })
})

describe('judge code at the proxy', () => {
  it('passes x-judge-code on and nothing else that identifies the visitor', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
    await forward(req('/api/live/replays', { method: 'POST', body: '{}', headers: { 'x-judge-code': 'c0de', 'content-type': 'application/json', cookie: 'a=1', authorization: 'Bearer t' } }), '/api/live/replays', f as unknown as typeof fetch)
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect([...(init.headers as Headers).keys()].sort()).toEqual(['content-type', 'x-judge-code'])
    expect((init.headers as Headers).get('x-judge-code')).toBe('c0de')
  })
  it('passes a 401 from judge mode back to the browser unchanged', async () => {
    const f = vi.fn(async () => new Response('{"detail":"This needs the judge code.","judge":"missing"}', { status: 401, headers: { 'content-type': 'application/json' } }))
    const res = await forward(req('/api/benchmarks', { method: 'POST', body: '{}' }), '/api/benchmarks', f as unknown as typeof fetch)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ detail: 'This needs the judge code.', judge: 'missing' })
  })
  it('forwards the keep-alive ping like any other read', async () => {
    const f = vi.fn(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubEnv('INCIDENTIQ_API_URL', 'https://backend.example.org')
    expect((await forward(req('/ping'), '/ping', f as unknown as typeof fetch)).status).toBe(200)
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('https://backend.example.org/ping')
    vi.unstubAllEnvs()
  })
})
describe('read-only and body limit at the proxy (second layer)', () => {
  it.each([['on', true], ['true', true], ['typo', true], ['off', false], ['', false], [undefined, false]])('INCIDENTIQ_READ_ONLY=%s -> %s', (value, expected) => {
    expect(readOnly({ INCIDENTIQ_READ_ONLY: value as string | undefined })).toBe(expected)
  })
  it('public demo forces read-only', () => { expect(readOnly({ INCIDENTIQ_READ_ONLY: 'off', INCIDENTIQ_PUBLIC_DEMO: 'on' })).toBe(true) })

  it('refuses POST without calling the backend when read-only, but still serves GET', async () => {
    vi.stubEnv('INCIDENTIQ_READ_ONLY', 'on')
    const f = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
    const post = await forward(req('/api/incidents/upload', { method: 'POST', body: 'x' }), '/api/incidents/upload', f as unknown as typeof fetch)
    expect(post.status).toBe(403)
    expect(f).not.toHaveBeenCalled()
    expect((await forward(req('/api/incidents'), '/api/incidents', f as unknown as typeof fetch)).status).toBe(200)
    vi.unstubAllEnvs()
  })

  it('rejects a declared body above the limit before forwarding', async () => {
    vi.stubEnv('INCIDENTIQ_MAX_BODY_BYTES', '2048')
    const f = vi.fn(async () => new Response('{}'))
    const r = await forward(req('/api/incidents/upload', { method: 'POST', body: 'a'.repeat(5000), headers: { 'content-length': '5000' } }), '/api/incidents/upload', f as unknown as typeof fetch)
    expect(r.status).toBe(413)
    expect(f).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })
})

// Task 7.2 (Requirements 14.2, 14.7): public-demo mode at the proxy.
describe('public-demo mode at the proxy', () => {
  const upstream = () => vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
  const METHODS = ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'PURGE', 'MKCOL', 'post', 'delete']  // every method the Request constructor accepts, plus custom ones

  it.each(METHODS)('refuses %s on /api/* before any backend fetch, even when INCIDENTIQ_READ_ONLY is explicitly off', async method => {
    vi.stubEnv('INCIDENTIQ_PUBLIC_DEMO', 'on')
    vi.stubEnv('INCIDENTIQ_READ_ONLY', 'off')
    const f = upstream()
    const withBody = !['HEAD', 'OPTIONS'].includes(method)
    const request = req('/api/benchmarks', { method, body: withBody ? '{}' : undefined })
    const res = await forward(request, '/api/benchmarks', f as unknown as typeof fetch)
    expect([403, 405]).toContain(res.status)
    expect(f).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('answers POST with 403 (read-only) and every other write method with 405, never reaching the backend', async () => {
    vi.stubEnv('INCIDENTIQ_PUBLIC_DEMO', 'on')
    const f = upstream()
    for (const [method, status] of [['POST', 403], ['PUT', 405], ['PATCH', 405], ['DELETE', 405]] as const) {
      const res = await forward(req('/api/agent-versions/v2/activate', { method, body: '{}' }), '/api/agent-versions/v2/activate', f as unknown as typeof fetch)
      expect(res.status, method).toBe(status)
    }
    expect(f).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('still serves GET to INCIDENTIQ_API_URL in public-demo mode', async () => {
    vi.stubEnv('INCIDENTIQ_PUBLIC_DEMO', 'on')
    vi.stubEnv('INCIDENTIQ_API_URL', 'http://backend:8000')
    const f = upstream()
    expect((await forward(req('/api/incidents'), '/api/incidents', f as unknown as typeof fetch)).status).toBe(200)
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('http://backend:8000/api/incidents')
    vi.unstubAllEnvs()
  })

  it('takes the backend address only from INCIDENTIQ_API_URL, ignoring any other address-like variable', async () => {
    vi.stubEnv('NEXT_PUBLIC_INCIDENTIQ_API_URL', 'http://decoy-public:1')
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://decoy-public:2')
    vi.stubEnv('INCIDENTIQ_BACKEND_URL', 'http://decoy-backend:3')
    vi.stubEnv('API_URL', 'http://decoy-api:4')
    vi.stubEnv('BACKEND_URL', 'http://decoy-b:5')
    vi.stubEnv('INCIDENTIQ_API_URL', undefined as unknown as string)
    const f = upstream()
    await forward(req('/api/incidents'), '/api/incidents', f as unknown as typeof fetch)
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('http://127.0.0.1:8000/api/incidents')  // default, not a decoy
    vi.stubEnv('INCIDENTIQ_API_URL', 'http://real:9')
    const g = upstream()
    await forward(req('/api/incidents'), '/api/incidents', g as unknown as typeof fetch)
    expect((g.mock.calls[0] as unknown as [string])[0]).toBe('http://real:9/api/incidents')
    vi.unstubAllEnvs()
  })

  it('reads only INCIDENTIQ_* variables in the proxy source, and the only one that names an address is INCIDENTIQ_API_URL', () => {
    const source = readFileSync(join(__dirname, 'backend-proxy.ts'), 'utf8')
    const names = new Set([...source.matchAll(/env\.([A-Z0-9_]+)/g)].map(m => m[1]))
    expect([...names].sort()).toEqual(['INCIDENTIQ_API_URL', 'INCIDENTIQ_MAX_BODY_BYTES', 'INCIDENTIQ_PUBLIC_DEMO', 'INCIDENTIQ_READ_ONLY'])
    expect(source).not.toMatch(/NEXT_PUBLIC_/)
    expect([...names].filter(n => /URL|HOST|ADDR|ORIGIN/.test(n))).toEqual(['INCIDENTIQ_API_URL'])
  })

  it('has no NEXT_PUBLIC_ variable anywhere in the frontend source, config or Dockerfile outside negative assertions', () => {
    const root = join(__dirname, '..', '..')
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (['node_modules', '.next', 'test-results'].includes(name)) continue
        const p = join(dir, name)
        if (statSync(p).isDirectory()) { walk(p); continue }
        if (/\.(png|ico|woff2?|tsbuildinfo)$/.test(name) || name === 'package-lock.json') continue
        if (readFileSync(p, 'utf8').includes('NEXT_PUBLIC_')) hits.push(relative(root, p))
      }
    }
    walk(root)
    expect(hits.sort()).toEqual(['src/migration.test.ts', 'src/server/backend-proxy.test.ts'])  // only tests that assert the variable is absent
  })
})

// Feature: submission-freeze-readiness, Property 10: Every non-GET route is blocked in public-demo mode (frontend). Validates: Requirements 14.2
describe('property: public-demo mode refuses every non-GET/HEAD /api/* request at the proxy', () => {
  // Methods the Request constructor accepts (it rejects CONNECT, TRACE and TRACK), plus custom tokens and mixed case. GET/HEAD are excluded, as in the requirement.
  const method = fc.oneof(
    fc.constantFrom('POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'PURGE', 'MKCOL', 'post', 'Delete', 'pAtCh'),
    fc.stringMatching(/^[A-Z]{3,10}$/).filter(m => !['GET', 'HEAD', 'CONNECT', 'TRACE', 'TRACK'].includes(m)),
  )
  const segment = fc.oneof(fc.stringMatching(/^[A-Za-z0-9_.~-]{1,20}$/).filter(s => s !== '.' && s !== '..'), fc.constantFrom('incidents', 'benchmarks', 'agent-versions', 'activate', 'upload', 'sources', 'notifications'))
  const path = fc.array(segment, { minLength: 1, maxLength: 5 }).map(parts => '/api/' + parts.map(encodeURIComponent).join('/'))
  const query = fc.oneof(fc.constant(''), fc.stringMatching(/^[a-z]{1,6}=[A-Za-z0-9]{0,8}$/).map(q => '?' + q))

  it('answers 403 for POST and 405 for every other method, and never calls fetch', async () => {
    vi.stubEnv('INCIDENTIQ_PUBLIC_DEMO', 'on')
    vi.stubEnv('INCIDENTIQ_READ_ONLY', 'off')
    try {
      await fc.assert(fc.asyncProperty(method, path, query, fc.string({ maxLength: 50 }), async (m, p, q, body) => {
        const f = vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
        const noBody = m.toUpperCase() === 'OPTIONS'
        const res = await forward(req(p + q, { method: m, body: noBody ? undefined : body }), p, f as unknown as typeof fetch)
        expect(res.status).toBe(m.toUpperCase() === 'POST' ? 403 : 405)
        expect(f).not.toHaveBeenCalled()
      }), { numRuns: 200 })
    } finally { vi.unstubAllEnvs() }
  })
})
