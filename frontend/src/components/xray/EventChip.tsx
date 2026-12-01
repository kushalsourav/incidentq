'use client'

import type { CitationLink } from './xrayModel'

type Props = {
  id: string
  /** Citation check result for this id (Investigation Lens). Absent for ids that are not citations, such as evaluator refs. */
  link?: CitationLink
  /** True when the id is among the loaded evidence rows. Only a loaded id can be selected on the canvas. */
  loaded: boolean
  selected: boolean
  /** True when the evidence list stopped at the row cap, so an unloaded id may still belong to this incident. */
  capped?: boolean
  onSelect: (id: string) => void
}

/** One evidence id as a button. Click selects the same event on the canvas (scroll, focus and inspector included). Status is written out, not only coloured. */
export function EventChip({ id, link, loaded, selected, capped, onSelect }: Props) {
  const reasons = link?.invalid ? (link.invalidReasons.length ? link.invalidReasons.map(r => r.replace(/_/g, ' ')).join(', ') : 'rejected') : ''
  const note = link?.invalid ? `invalid: ${reasons}` : !loaded ? 'not in loaded evidence' : ''
  const tone = link?.invalid ? ' bad' : ''
  return <span className="inline-flex max-w-full flex-col items-start gap-0 align-top">
    <button type="button" className={'chip' + tone + (selected ? ' !border-on-surface-variant !text-white' : '')} disabled={!loaded} aria-pressed={loaded ? selected : undefined}
      aria-label={loaded ? `Select evidence ${id} on the canvas` : `Evidence ${id} is not in the loaded evidence${link?.invalid ? `, invalid citation: ${reasons}` : ''}`}
      title={loaded ? 'Select this event on the canvas' : capped ? 'Not among the loaded rows; it may be one of the rows that were not loaded' : 'Not among the loaded evidence rows'}
      onClick={() => onSelect(id)}>{id}</button>
    {note && <small className="text-body-s text-error">{note}{!loaded && link?.invalid ? '; not in loaded evidence' : ''}</small>}
  </span>
}

export function EventChips({ ids, links, loadedIds, selectedId, capped, onSelect }: {
  ids: readonly string[]; links?: Record<string, CitationLink>; loadedIds: ReadonlySet<string>; selectedId: string | null; capped?: boolean; onSelect: (id: string) => void
}) {
  if (!ids.length) return <small className="text-on-surface-variant">no evidence ids</small>
  return <span className="inline-flex flex-wrap gap-1">{ids.map(id => <EventChip key={id} id={id} link={links?.[id]} loaded={loadedIds.has(id)} selected={selectedId === id} capped={capped} onSelect={onSelect} />)}</span>
}
