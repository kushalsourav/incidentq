import { useRouter } from 'next/navigation'

export type Route =
  | { screen: 'start' }
  | { screen: 'outage' }
  | { screen: 'upload' }
  | { screen: 'cases' }
  | { screen: 'case'; incidentId: string }
  | { screen: 'benchmarks' }
  | { screen: 'about' }
  | { screen: 'live' }
  | { screen: 'lab'; open?: string; incidentId?: string }
  | { screen: 'incidents'; incidentId?: string }
  | { screen: 'investigate'; incidentId: string; runId?: string }
  | { screen: 'evaluation'; incidentId: string; runId?: string }
  | { screen: 'detection'; incidentId: string }
  | { screen: 'graph'; incidentId: string; evidenceId?: string }
  | { screen: 'xray'; incidentId: string; evidenceId?: string }
  | { screen: 'improvements' }
  | { screen: 'sources' }
  | { screen: 'notifications' }

/** Parse a URL pathname into an app route. A query string is accepted; `?evidence=<id>` selects an evidence row on the graph and X-Ray routes.
 *  Unknown paths fall back to the incident explorer. */
export function parsePath(pathname: string): Route {
  const [path, query = ''] = pathname.split('#')[0].split('?', 2)
  const evidenceId = new URLSearchParams(query).get('evidence') || undefined
  const parts = path.split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p) } catch { return p } })
  if (parts.length === 0) return { screen: 'start' }
  if (parts[0] === 'cases') return { screen: 'cases' }
  if (parts[0] === 'new' && parts[1] === 'outage') return { screen: 'outage' }
  if (parts[0] === 'new' && parts[1] === 'system') return { screen: 'upload' }
  if (parts[0] === 'case' && parts[1]) return { screen: 'case', incidentId: parts[1] }
  if (parts[0] === 'benchmarks') return { screen: 'benchmarks' }
  if (parts[0] === 'about') return { screen: 'about' }
  if (parts[0] === 'live') return { screen: 'live' }
  if (parts[0] === 'lab') return { screen: 'lab', open: new URLSearchParams(query).get('open') || undefined, incidentId: new URLSearchParams(query).get('case') || undefined }
  if (parts[0] === 'investigate' && parts[1]) return { screen: 'investigate', incidentId: parts[1], runId: parts[2] }
  if (parts[0] === 'evaluation' && parts[1]) return { screen: 'evaluation', incidentId: parts[1], runId: parts[2] }
  if (parts[0] === 'detection' && parts[1]) return { screen: 'detection', incidentId: parts[1] }
  if (parts[0] === 'graph' && parts[1]) return { screen: 'graph', incidentId: parts[1], evidenceId }
  if (parts[0] === 'xray' && parts[1]) return { screen: 'xray', incidentId: parts[1], evidenceId }
  if (parts[0] === 'improvements') return { screen: 'improvements' }
  if (parts[0] === 'sources') return { screen: 'sources' }
  if (parts[0] === 'notifications') return { screen: 'notifications' }
  return { screen: 'incidents', incidentId: parts[0] === 'incidents' ? parts[1] : undefined }
}

const evidenceQuery = (id?: string) => (id ? `?evidence=${encodeURIComponent(id)}` : '')

export function hrefFor(route: Route): string {
  const enc = encodeURIComponent
  switch (route.screen) {
    case 'start': return '/'
    case 'outage': return '/new/outage'
    case 'upload': return '/new/system'
    case 'cases': return '/cases'
    case 'case': return `/case/${enc(route.incidentId)}`
    case 'benchmarks': return '/benchmarks'
    case 'about': return '/about'
    case 'live': return '/live'
    case 'lab': { const q = new URLSearchParams(); if (route.open) q.set('open', route.open); if (route.incidentId) q.set('case', route.incidentId); const qs = q.toString(); return qs ? `/lab?${qs}` : '/lab' }
    case 'incidents': return route.incidentId ? `/incidents/${enc(route.incidentId)}` : '/incidents'
    case 'investigate': return `/investigate/${enc(route.incidentId)}${route.runId ? '/' + enc(route.runId) : ''}`
    case 'evaluation': return `/evaluation/${enc(route.incidentId)}${route.runId ? '/' + enc(route.runId) : ''}`
    case 'detection': return `/detection/${enc(route.incidentId)}`
    case 'graph': return `/graph/${enc(route.incidentId)}${evidenceQuery(route.evidenceId)}`
    case 'xray': return `/xray/${enc(route.incidentId)}${evidenceQuery(route.evidenceId)}`
    case 'improvements': return '/improvements'
    case 'sources': return '/sources'
    case 'notifications': return '/notifications'
  }
}

/** Client-side navigation helper (wraps the App Router so components and tests share one seam). */
export function useNavigate(): (href: string) => void {
  const router = useRouter()
  return (href: string) => router.push(href)
}
