import { useRouter } from 'next/navigation'
export type Route =
  | { screen: 'start' }
  | { screen: 'outage' }
  | { screen: 'upload' }
  | { screen: 'cases' }
  | { screen: 'case'; incidentId: string }
  | { screen: 'agent' }
  | { screen: 'how'; open?: string; incidentId?: string }
/** Parse a URL pathname into an app route. Old paths (live, cases, case, benchmarks, lab and the per-incident screens) are redirected by their pages; here they map to where they went. */
export function parsePath(pathname: string): Route {
  const [path, query = ''] = pathname.split('#')[0].split('?', 2)
  const parts = path.split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p) } catch { return p } })
  if (parts.length === 0 || parts[0] === 'live') return { screen: 'start' }
  if (parts[0] === 'new' && parts[1] === 'outage') return { screen: 'outage' }
  if (parts[0] === 'new' && parts[1] === 'system') return { screen: 'upload' }
  if ((parts[0] === 'incidents' || parts[0] === 'case') && parts[1]) return { screen: 'case', incidentId: parts[1] }
  if (parts[0] === 'agent' || parts[0] === 'benchmarks') return { screen: 'agent' }
  if (parts[0] === 'how-it-works' || parts[0] === 'lab') return { screen: 'how', open: new URLSearchParams(query).get('open') || undefined, incidentId: new URLSearchParams(query).get('case') || undefined }
  return { screen: 'cases' }
}
export function hrefFor(route: Route): string {
  const enc = encodeURIComponent
  switch (route.screen) {
    case 'start': return '/'
    case 'outage': return '/new/outage'
    case 'upload': return '/new/system'
    case 'cases': return '/incidents'
    case 'case': return `/incidents/${enc(route.incidentId)}`
    case 'agent': return '/agent'
    case 'how': { const q = new URLSearchParams(); if (route.open) q.set('open', route.open); if (route.incidentId) q.set('case', route.incidentId); const qs = q.toString(); return qs ? `/how-it-works?${qs}` : '/how-it-works' }
  }
}
/** Client-side navigation helper (wraps the App Router so components and tests share one seam). */
export function useNavigate(): (href: string) => void {
  const router = useRouter()
  return (href: string) => router.push(href)
}
