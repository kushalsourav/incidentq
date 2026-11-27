import { useEffect, useState } from 'react'

export type Route =
  | { screen: 'incidents'; incidentId?: string }
  | { screen: 'investigate'; incidentId: string; runId?: string }
  | { screen: 'evaluation'; incidentId: string; runId?: string }

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'investigate' && parts[1]) return { screen: 'investigate', incidentId: parts[1], runId: parts[2] }
  if (parts[0] === 'evaluation' && parts[1]) return { screen: 'evaluation', incidentId: parts[1], runId: parts[2] }
  return { screen: 'incidents', incidentId: parts[0] === 'incidents' ? parts[1] : undefined }
}

export function hrefFor(route: Route): string {
  const enc = encodeURIComponent
  switch (route.screen) {
    case 'incidents': return route.incidentId ? `#/incidents/${enc(route.incidentId)}` : '#/incidents'
    case 'investigate': return `#/investigate/${enc(route.incidentId)}${route.runId ? '/' + enc(route.runId) : ''}`
    case 'evaluation': return `#/evaluation/${enc(route.incidentId)}${route.runId ? '/' + enc(route.runId) : ''}`
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}
