'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Network, X } from '@/components/ui/icons'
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
  return <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 border-b border-outline-variant py-1"><dt className="text-on-surface-variant">{label}</dt><dd className="m-0 break-words text-on-surface">{children}</dd></div>
}

type Props = { evidence: Evidence | null; incidentId: string; citation?: CitationLink | null; hiddenByFilters?: boolean; onClear?: () => void }

export function EventInspector({ evidence, incidentId, citation, hiddenByFilters, onClear }: Props) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle')
  const id = evidence?.id
  const messageRef = useRef<HTMLPreElement>(null)
  const [cut, setCut] = useState(false)
  useEffect(() => { setCopied('idle') }, [id])
  useEffect(() => { const el = messageRef.current; setCut(!!el && el.scrollHeight > el.clientHeight + 1) }, [id, evidence?.message])
  if (!evidence) return <aside className="panel p-4 text-body-s text-on-surface-variant" aria-label="Event inspector">
    <h3 className="font-sans font-semibold text-body-m text-on-surface">Event inspector</h3>
    <p className="mt-2">Select an event on the canvas to see the original stored evidence row. Everything shown here is read from the saved record; nothing is generated.</p>
  </aside>
  const attrs = formatAttributes(evidence.attributes)
  const copy = async () => {
    try { await navigator.clipboard.writeText(evidence.id); setCopied('ok') } catch { setCopied('failed') }
  }
  const level = evidence.level || 'unknown'
  return <aside className="panel flex flex-col gap-3 p-4 text-body-s" aria-label="Event inspector">
    <div className="flex items-start justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2"><span className={'level ' + level.toLowerCase()}>{level}</span><b className="text-body-m">{evidence.service}</b></div>
      {onClear && <button type="button" className="ghost !px-2 !py-1" onClick={onClear} aria-label="Clear selection"><X size={14} aria-hidden /></button>}
    </div>
    {hiddenByFilters && <p className="text-body-s text-warning" role="note">This event is hidden by the current filters. It is still selected.</p>}
    {citation && <p className={'rounded-sm border px-3 py-2 text-body-s ' + (citation.status === 'valid' ? 'border-primary bg-primary-container text-primary' : 'border-error bg-error-container text-error')} role="note">
      {CITATION_TEXT[citation.status]}{citation.invalidReasons.length > 0 && ` Reason: ${citation.invalidReasons.join(', ').replace(/_/g, ' ')}.`}</p>}
    <section aria-label="Stored message">
      <h4 className="mb-1 text-body-s text-on-surface-variant">Message as stored</h4>
      <pre ref={messageRef} tabIndex={0} role="group" aria-label="Message text, scrollable" data-testid="inspector-message" className="m-0 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-surface-container p-2 font-mono text-body-s text-on-surface">{evidence.message}</pre>
      {cut && <p className="mt-1 text-body-s text-warning" data-testid="inspector-message-cue">The message continues below. Scroll inside the box to read all of it.</p>}
    </section>
    <dl className="m-0">
      <Field label="Timestamp (raw)">{evidence.timestamp ?? <em className="text-on-surface-variant">none stored</em>}</Field>
      <Field label="Timestamp (UTC)">{evidence.ts_utc ?? <em className="text-on-surface-variant">none; this event is untimed</em>}</Field>
      <Field label="Service">{evidence.service}</Field>
      <Field label="Level">{evidence.level}</Field>
      <Field label="Kind">{evidence.kind ?? <em className="text-on-surface-variant">not returned</em>}</Field>
      <Field label="Source alias">{evidence.source_alias || <em className="text-on-surface-variant">none</em>}</Field>
      <Field label="Source"><code className="text-body-s">{evidence.source_file}:{evidence.source_line}</code></Field>
      <Field label="Evidence id"><span className="flex flex-wrap items-center gap-2"><code className="break-all text-body-s">{evidence.id}</code>
        <button type="button" className="ghost !px-2 !py-1 text-body-s" onClick={() => void copy()} aria-label={`Copy evidence id ${evidence.id}`}>{copied === 'ok' ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}Copy</button>
        <span role="status" className="text-body-s text-primary">{copied === 'ok' ? 'Copied' : copied === 'failed' ? <span className="text-error">Copy failed</span> : ''}</span></span></Field>
    </dl>
    <section aria-label="Attributes">
      <h4 className="mb-1 text-body-s text-on-surface-variant">Attributes</h4>
      {attrs.note && <p className="mb-1 text-body-s text-warning">{attrs.note}</p>}
      {attrs.text !== '' && <pre data-testid="inspector-attributes" className="m-0 max-h-48 overflow-auto rounded-sm bg-surface-container p-2 font-mono text-body-s text-on-surface-variant">{attrs.text}</pre>}
    </section>
    <Link className="inline-flex w-fit items-center gap-2 rounded-sm border border-outline-variant bg-surface-container-high px-3 py-1 text-body-s text-on-surface no-underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info" href={hrefFor({ screen: 'graph', incidentId, evidenceId: evidence.id })}><Network size={14} aria-hidden />Open in Evidence Graph</Link>
  </aside>
}
