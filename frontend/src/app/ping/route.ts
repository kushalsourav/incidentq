import { forward } from '@/server/backend-proxy'
export const dynamic = 'force-dynamic'
/** A cold backend on a free host can take close to a minute to answer; the page keeps asking, so the proxy only needs to wait this long once. */
export const maxDuration = 60
export const GET = (request: Request) => forward(request, '/ping')
