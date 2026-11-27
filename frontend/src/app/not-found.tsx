import Link from 'next/link'

export default function NotFound() {
  return <div className="rounded-xl border border-[#27384b] bg-[#141d2a] p-8 text-sm text-[#9daebe]">
    <h2 className="mb-2 font-display text-lg text-[#e2e9f4]">Page not found</h2>
    <p className="mb-4">That address does not match an IncidentIQ screen.</p>
    <Link href="/incidents" className="primary linkbtn inline-flex">Back to incidents</Link>
  </div>
}
