'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Network, X } from 'lucide-react'
import type { Evidence } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import type { CitationLink } from './xrayModel'

/** Pretty-prints the stored attributes JSON. An empty object is shown as `{}`. Text that is not valid JSON is shown as stored. */
export function formatAttributes(raw: string | undefined | null): { text: string; note: string | null } {
  if (raw === undefined || raw === null) return { text: '', note: 'The API did not return attributes for this row.' }
  try { return { text: JSON.stringify(JSON.parse(raw), null, 2), note: null } } catch { return { text: raw, note: 'Stored attributes are not valid JSON; shown as stored.' } }
}

const CITATION_TEXT: Record<CitationLink['status'], string> = {
  valid: 'Cited by the saved run and the citation check accepted it.',
  invalid: 'Cited by the saved run, but the citation check rejected it.',
  missing: 'Cited by the saved run, but this id is not among the loaded evidence rows.',
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 border-b border-[#1f2d3d] py-1.5"><dt className="text-[#7d92a6]">{label}</dt><dd className="m-0 break-words text-[#d3e1ec]">{children}</dd></div>
}

type Props = { evidence: Evidence | null; incidentId: string; citation?: CitationLink | null; hiddenByFilters?: boolean; onClear?: () => void }

export function EventInspector({ evidence, incidentId, citation, hiddenByFilters, onClear }: Props) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle')
  const id = evidence?.id
  const messageRef = useRef<HTMLPreElement>(null)
  const [cut, setCut] = useState(false)
  useEffect(() => { setCopied('idle') }, [id])
  useEffect(() => { const el = messageRef.current; setCut(!!el && el.scrollHeight > el.clientHeight + 1) }, [id, evidence?.message])
  if (!evidence) return <aside className="panel p-4 text-xs text-[#8399ad]" aria-label="Event inspector">
    <h3 className="font-display text-sm text-[#d3e1ec]">Event inspector</h3>
    <p className="mt-2 leading-relaxed">Select an event on the canvas to see the original stored evidence row. Everything shown here is read from the saved record; nothing is generated.</p>
  </aside>
  const attrs = formatAttributes(evidence.attributes)
  const copy = async () => {
    try { await navigator.clipboard.writeText(evidence.id); setCopied('ok') } catch { setCopied('failed') }
  }
  const level = evidence.level || 'unknown'
  return <aside className="panel flex flex-col gap-3 p-4 text-xs" aria-label="Event inspector">
    <div className="flex items-start justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2"><span className={'level ' + level.toLowerCase()}>{level}</span><b className="text-[13px]">{evidence.service}</b></div>
      {onClear && <button type="button" className="ghost !px-2 !py-1" onClick={onClear} aria-label="Clear selection"><X size={14} aria-hidden /></button>}
    </div>
    {hiddenByFilters && <p className="text-[11px] text-[#f0d9a3]" role="note">This event is hidden by the current filters. It is still selected.</p>}
    {citation && <p className={'rounded-md border px-3 py-2 text-[11.5px] ' + (citation.status === 'valid' ? 'border-[#2f7a5a] bg-[#1f4235] text-[#8fe0bb]' : 'border-[#874e54] bg-[#38252b] text-[#f4b6b7]')} role="note">
      {CITATION_TEXT[citation.status]}{citation.invalidReasons.length > 0 && ` Reason: ${citation.invalidReasons.join(', ').replace(/_/g, ' ')}.`}</p>}
    <section aria-label="Stored message">
      <h4 className="mb-1 text-[10px] uppercase tracking-[.12em] text-[#7d92a6]">Message as stored</h4>
      <pre ref={messageRef} tabIndex={0} role="group" aria-label="Message text, scrollable" data-testid="inspector-message" className="m-0 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#0f1824] p-2.5 font-mono text-[12px] leading-relaxed text-[#e3edf5]">{evidence.message}</pre>
      {cut && <p className="mt-1 text-[11px] text-[#f0d9a3]" data-testid="inspector-message-cue">The message continues below. Scroll inside the box to read all of it.</p>}
    </section>
    <dl className="m-0">
      <Field label="Timestamp (raw)">{evidence.timestamp ?? <em className="text-[#7d92a6]">none stored</em>}</Field>
      <Field label="Timestamp (UTC)">{evidence.ts_utc ?? <em className="text-[#7d92a6]">none; this event is untimed</em>}</Field>
      <Field label="Service">{evidence.service}</Field>
      <Field label="Level">{evidence.level}</Field>
      <Field label="Kind">{evidence.kind ?? <em className="text-[#7d92a6]">not returned</em>}</Field>
      <Field label="Source alias">{evidence.source_alias || <em className="text-[#7d92a6]">none</em>}</Field>
      <Field label="Source"><code className="text-[11px]">{evidence.source_file}:{evidence.source_line}</code></Field>
      <Field label="Evidence id"><span className="flex flex-wrap items-center gap-2"><code className="break-all text-[11px]">{evidence.id}</code>
        <button type="button" className="ghost !px-2 !py-1 text-[11px]" onClick={() => void copy()} aria-label={`Copy evidence id ${evidence.id}`}>{copied === 'ok' ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}Copy</button>
        <span role="status" className="text-[11px] text-[#8fe0bb]">{copied === 'ok' ? 'Copied' : copied === 'failed' ? <span className="text-[#f4b6b7]">Copy failed</span> : ''}</span></span></Field>
    </dl>
    <section aria-label="Attributes">
      <h4 className="mb-1 text-[10px] uppercase tracking-[.12em] text-[#7d92a6]">Attributes</h4>
      {attrs.note && <p className="mb-1 text-[11px] text-[#f0d9a3]">{attrs.note}</p>}
      {attrs.text !== '' && <pre data-testid="inspector-attributes" className="m-0 max-h-48 overflow-auto rounded-lg bg-[#0f1824] p-2.5 font-mono text-[11px] text-[#b7c8d6]">{attrs.text}</pre>}
    </section>
    <Link className="inline-flex w-fit items-center gap-2 rounded-lg border border-[#304357] bg-[#1d2939] px-3 py-1.5 text-[11.5px] text-[#c9d6e4] no-underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9fe3ff]" href={hrefFor({ screen: 'graph', incidentId, evidenceId: evidence.id })}><Network size={14} aria-hidden />Open in Evidence Graph</Link>
  </aside>
}
