'use client'

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <div role="alert" className="rounded-xl border border-danger bg-danger-soft p-6 text-sm text-danger">
    <h2 className="mb-2 font-sans font-semibold text-lg">This screen failed to render</h2>
    <p className="mb-4 text-danger">{error.message || 'Unexpected error.'}{error.digest ? ` (ref ${error.digest})` : ''}</p>
    <button type="button" className="ghost" onClick={() => reset()}>Try again</button>
  </div>
}
