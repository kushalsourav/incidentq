import Link from 'next/link'

export default function NotFound() {
  return <div className="rounded-xl border border-hairline bg-surface-2 p-8 text-sm text-fg-2">
    <h2 className="mb-2 font-sans font-semibold text-lg text-fg">Page not found</h2>
    <p className="mb-4">That address does not match an IncidentIQ screen.</p>
    <Link href="/incidents" className="primary linkbtn inline-flex">Back to incidents</Link>
  </div>
}
