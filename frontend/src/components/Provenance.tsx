'use client'

import type { Incident } from '@/lib/api'

export const SOURCE_KIND_LABEL: Record<string, string> = {
  'controlled-synthetic': 'CONTROLLED SAMPLE',
  'user-upload': 'USER UPLOAD',
  'public-dataset': 'PUBLIC DATASET',
  'live-cloudwatch': 'LIVE · CLOUDWATCH',
  'live-opensearch': 'LIVE · OPENSEARCH',
}

/** Short badge: where the incident's evidence came from. Unknown kinds are shown verbatim, never guessed. */
export function sourceBadge(i: Pick<Incident, 'source_kind' | 'provenance'>): string {
  const base = SOURCE_KIND_LABEL[i.source_kind] ?? i.source_kind.toUpperCase()
  const ds = i.provenance?.dataset
  return i.source_kind === 'public-dataset' && typeof ds === 'string' ? `${base} · ${ds.toUpperCase()}` : base
}

/** Full provenance details for an incident, from the stored provenance record only. */
export function ProvenanceDetails({ incident }: { incident: Incident }) {
  const p = incident.provenance ?? {}
  if (incident.source_kind === 'controlled-synthetic') {
    return <p className="text-body-s text-on-surface-variant" aria-label="Provenance">Controlled synthetic scenario written for this project. Not real or production data.</p>
  }
  if (incident.source_kind === 'user-upload') {
    return <p className="text-body-s text-on-surface-variant" aria-label="Provenance">Uploaded by a user. Origin not verified; no ground truth, so evaluations are unverified.</p>
  }
  const cites = Array.isArray(p.citation) ? p.citation : p.citation ? [p.citation] : []
  return <div className="text-body-s text-on-surface-variant" aria-label="Provenance">
    {p.authentic === true && <b className="text-primary">Authentic source data. </b>}
    {p.dataset && <>Dataset <b>{String(p.dataset)}</b>{p.path || p.commit ? <span title={[p.path, p.commit].filter(Boolean).map(String).join(' @ ')}> (hover for source file)</span> : null}. </>}
    {p.location && <span title={String(p.location)}>Source recorded. </span>}
    {p.license && <>License: {String(p.license)}. </>}
    {p.terms && <>Terms: {String(p.terms)} </>}
    {p.upstream && <a href={String(p.upstream)} target="_blank" rel="noreferrer noopener">upstream</a>}
    {cites.length > 0 && <div>Cite: {cites.map(String).join(' · ')}</div>}
    {p.labels && <div>{String(p.labels)}</div>}
    {p.labels_excluded && <div>{String(p.labels_excluded)}</div>}
    {typeof p.untimed_records === 'number' && p.untimed_records > 0 && <div>{p.untimed_records} record(s) have no usable timestamp in the source and are not placed on a time axis.</div>}
  </div>
}
