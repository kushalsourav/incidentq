import { forward } from '@/server/backend-proxy'

export const dynamic = 'force-dynamic'

export const GET = (request: Request) => forward(request, '/health')
