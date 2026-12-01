'use client'

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <div role="alert" className="rounded-md border border-error bg-error-container p-6 text-body-m text-error">
    <h2 className="mb-2 font-sans font-semibold text-title-l">This screen failed to render</h2>
    <p className="mb-4 text-error">{error.message || 'Unexpected error.'}{error.digest ? ` (ref ${error.digest})` : ''}</p>
    <button type="button" className="ghost" onClick={() => reset()}>Try again</button>
  </div>
}
