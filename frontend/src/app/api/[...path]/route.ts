import { apiPathFromSegments, forward } from '@/server/backend-proxy'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ path?: string[] }> }

async function handle(request: Request, { params }: Ctx): Promise<Response> {
  const path = apiPathFromSegments((await params).path)
  if (!path) return Response.json({ detail: 'Bad request path' }, { status: 400 })
  return forward(request, path)
}

export const GET = handle
export const POST = handle
