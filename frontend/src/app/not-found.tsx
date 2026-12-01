import Link from 'next/link'

export default function NotFound() {
  return <div className="rounded-md border border-outline-variant bg-surface-container p-8 text-body-m text-on-surface-variant">
    <h2 className="mb-2 font-sans font-semibold text-title-l text-on-surface">Page not found</h2>
    <p className="mb-4">That address does not match an IncidentIQ screen.</p>
    <Link href="/incidents" className="primary linkbtn inline-flex">Back to incidents</Link>
  </div>
}
