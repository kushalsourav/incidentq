'use client'

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <div role="alert" className="rounded-xl border border-[#874e54] bg-[#38252b] p-6 text-sm text-[#f4b6b7]">
    <h2 className="mb-2 font-display text-lg">This screen failed to render</h2>
    <p className="mb-4 text-[#e2b3b4]">{error.message || 'Unexpected error.'}{error.digest ? ` (ref ${error.digest})` : ''}</p>
    <button type="button" className="ghost" onClick={() => reset()}>Try again</button>
  </div>
}
