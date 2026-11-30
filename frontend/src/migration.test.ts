// Regression tests for the Vite -> Next.js App Router migration. They guard structure, security configuration and
// the API contract paths that the UI depends on. Behavior of the screens is covered in components/ui.test.tsx.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import config, { securityHeaders } from '../next.config'
import { resolveApiOrigin } from '@/server/backend-proxy'
import { API } from '@/lib/api'
import { hrefFor, parsePath } from '@/lib/nav'

const root = join(__dirname, '..')
const src = join(root, 'src')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}
const sourceFiles = walk(src).filter(f => /\.(ts|tsx|css)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('test-utils'))

describe('Vite remnants are gone', () => {
  it('has no Vite app files', () => {
    for (const f of ['index.html', 'vite.config.ts', 'src/main.tsx', 'src/vite-env.d.ts']) expect(existsSync(join(root, f)), f).toBe(false)
  })
  it('has no Vite scripts, dependencies or env usage', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const deps = { ...pkg.dependencies, ...pkg.devDependencies }
    expect(deps).not.toHaveProperty('@vitejs/plugin-react')
    expect(Object.values(pkg.scripts).join(' ')).not.toMatch(/\bvite\b/)
    for (const f of sourceFiles) {
      const text = readFileSync(f, 'utf8')
      expect(text, relative(root, f)).not.toMatch(/import\.meta\.env|VITE_/)
    }
  })
  it('uses Next.js, React 19 and Tailwind', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(pkg.scripts.build).toBe('next build')
    expect(pkg.scripts.dev).toContain('next dev')
    expect(pkg.dependencies).toHaveProperty('next')
    expect(pkg.dependencies).toHaveProperty('tailwindcss')
    expect(readFileSync(join(src, 'app/globals.css'), 'utf8')).toContain('@import "tailwindcss"')
  })
})

describe('App Router structure', () => {
  const routes = [
    'app/layout.tsx', 'app/page.tsx', 'app/loading.tsx', 'app/error.tsx', 'app/not-found.tsx',
    'app/incidents/[[...incidentId]]/page.tsx', 'app/xray/[incidentId]/page.tsx', 'app/graph/[incidentId]/page.tsx', 'app/investigate/[incidentId]/[[...runId]]/page.tsx', 'app/evaluation/[incidentId]/[[...runId]]/page.tsx',
  ]
  it.each(routes)('has %s', file => { expect(existsSync(join(src, file))).toBe(true) })
  it('marks interactive modules as Client Components and keeps route pages as Server Components', () => {
    for (const f of ['AppProvider', 'AppShell', 'screens', 'InvestigationStudio', 'EvaluationLab', 'IncidentExplorer', 'EvidenceChip', 'RunReport', 'ScoreCard', 'TraceView']) {
      expect(readFileSync(join(src, `components/${f}.tsx`), 'utf8').startsWith("'use client'"), f).toBe(true)
    }
    for (const f of routes.filter(r => r.endsWith('page.tsx'))) expect(readFileSync(join(src, f), 'utf8')).not.toContain("'use client'")
    expect(readFileSync(join(src, 'app/error.tsx'), 'utf8').startsWith("'use client'")).toBe(true)
  })
  it('keeps the M1 screens and their pieces', () => {
    for (const f of ['IncidentExplorer', 'InvestigationStudio', 'EvaluationLab', 'EvidenceChip', 'RunReport', 'TraceView', 'ScoreCard']) expect(existsSync(join(src, `components/${f}.tsx`))).toBe(true)
  })
})

describe('routes map to the old hash routes', () => {
  it.each([
    ['/incidents', { screen: 'incidents', incidentId: undefined }],
    ['/incidents/sample_checkout', { screen: 'incidents', incidentId: 'sample_checkout' }],
    ['/investigate/sample_checkout', { screen: 'investigate', incidentId: 'sample_checkout', runId: undefined }],
    ['/investigate/sample_checkout/run_1', { screen: 'investigate', incidentId: 'sample_checkout', runId: 'run_1' }],
    ['/evaluation/sample_checkout/run_1', { screen: 'evaluation', incidentId: 'sample_checkout', runId: 'run_1' }],
    ['/xray/sample_checkout', { screen: 'xray', incidentId: 'sample_checkout', evidenceId: undefined }],
    ['/xray/sample_checkout?evidence=ev_1', { screen: 'xray', incidentId: 'sample_checkout', evidenceId: 'ev_1' }],
    ['/graph/sample_checkout?evidence=a%2Fb', { screen: 'graph', incidentId: 'sample_checkout', evidenceId: 'a/b' }],
    ['/unknown', { screen: 'incidents', incidentId: undefined }],
  ])('parses %s', (path, route) => { expect(parsePath(path)).toEqual(route) })
  it('round-trips and encodes ids', () => {
    const r = { screen: 'evaluation', incidentId: 'a/b c', runId: 'r?1' } as const
    expect(parsePath(hrefFor(r))).toEqual(r)
    expect(hrefFor(r)).toBe('/evaluation/a%2Fb%20c/r%3F1')
  })
  it('builds X-Ray and graph links with an optional encoded evidence id, and round-trips them', () => {
    expect(hrefFor({ screen: 'xray', incidentId: 'inc 1' })).toBe('/xray/inc%201')
    expect(hrefFor({ screen: 'xray', incidentId: 'inc1', evidenceId: 'e/1 ?&' })).toBe('/xray/inc1?evidence=e%2F1%20%3F%26')
    expect(hrefFor({ screen: 'graph', incidentId: 'inc1', evidenceId: 'e1' })).toBe('/graph/inc1?evidence=e1')
    for (const r of [{ screen: 'xray', incidentId: 'a/b', evidenceId: 'x?y=1&z' }, { screen: 'graph', incidentId: 'a b', evidenceId: 'e#1' }] as const) expect(parsePath(hrefFor(r))).toEqual(r)
  })
})

describe('API communication', () => {
  it('browser code uses the same origin; the backend address is server-side only', () => {
    expect(API).toBe('')
    for (const f of sourceFiles.filter(f => !f.includes(`${join('src', 'server')}`))) {
      const text = readFileSync(f, 'utf8')
      expect(text, relative(root, f)).not.toMatch(/localhost:8000|127\.0\.0\.1:8000|NEXT_PUBLIC_/)
    }
    expect(readFileSync(join(root, '.env.example'), 'utf8')).not.toContain('NEXT_PUBLIC_')
  })
  it('has proxy route handlers for exactly /api/* and /health, and no rewrites', () => {
    expect(existsSync(join(src, 'app/api/[...path]/route.ts'))).toBe(true)
    expect(existsSync(join(src, 'app/health/route.ts'))).toBe(true)
    expect((config as { rewrites?: unknown }).rewrites).toBeUndefined()
    expect(readFileSync(join(src, 'server/backend-proxy.ts'), 'utf8').startsWith("import 'server-only'")).toBe(true)
  })
  it('defaults to loopback and validates INCIDENTIQ_API_URL', () => {
    expect(resolveApiOrigin({})).toBe('http://127.0.0.1:8000')
    expect(resolveApiOrigin({ INCIDENTIQ_API_URL: 'http://backend.internal:9000/' })).toBe('http://backend.internal:9000')
    expect(() => resolveApiOrigin({ INCIDENTIQ_API_URL: 'ftp://x' })).toThrow(/http or https/)
    expect(() => resolveApiOrigin({ INCIDENTIQ_API_URL: 'http://user:pw@host' })).toThrow(/credentials/)
    expect(() => resolveApiOrigin({ INCIDENTIQ_API_URL: 'not a url' })).toThrow(/valid URL/)
  })
  it('sets security headers and hides the framework header', async () => {
    const keys = securityHeaders.map(h => h.key)
    expect(keys).toEqual(expect.arrayContaining(['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Content-Security-Policy']))
    expect(config.poweredByHeader).toBe(false)
    const headers = await config.headers!()
    expect(headers[0].headers).toEqual(securityHeaders)
  })
  it('keeps every backend contract path the UI calls', () => {
    const used = new Set<string>()
    for (const f of sourceFiles.filter(f => /components|lib/.test(f) && !f.endsWith('.test.tsx'))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/['`](\/(?:api\/[a-z]+|health)[^'`$]*)/g)) used.add(m[1].replace(/\/$/, ''))
    }
    for (const p of ['/health', '/api/incidents', '/api/incidents/upload', '/api/evidence', '/api/investigations', '/api/evaluations']) {
      expect([...used].some(u => u.startsWith(p)), p).toBe(true)
    }
  })
})
