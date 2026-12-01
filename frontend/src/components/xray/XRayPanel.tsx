'use client'

import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

export type PanelTab = 'event' | 'investigation' | 'trust'
const ORDER: readonly PanelTab[] = ['event', 'investigation', 'trust']
const NAME: Record<PanelTab, string> = { event: 'Event', investigation: 'Investigation', trust: 'Trust' }

/** What the "selected event" line shows. Built from the stored row, never from the lenses. */
export type SelectedSummary = { id: string; severity: string; service: string; time: string; message: string }

type Props = {
  tab: PanelTab
  onTab: (tab: PanelTab) => void
  /** Text after the tab name (for example "3 cited"). Empty or absent: the tab shows its name only. */
  suffix?: Partial<Record<PanelTab, string>>
  summary: SelectedSummary | null
  event: ReactNode
  investigation: ReactNode
  trust: ReactNode
}

/**
 * One panel for the event inspector and the two lenses (ARIA tabs with automatic activation). All three panels stay mounted, so the lenses keep
 * reading their saved run and the canvas keeps its cited and flagged rings; the inactive ones are hidden. Each panel scrolls on its own and
 * keeps its scroll position when the user comes back to it.
 */
export function XRayPanel({ tab, onTab, suffix, summary, event, investigation, trust }: Props) {
  const uid = useId()
  const tabRefs = useRef<Partial<Record<PanelTab, HTMLButtonElement | null>>>({})
  const panelRefs = useRef<Partial<Record<PanelTab, HTMLDivElement | null>>>({})
  const tops = useRef<Record<PanelTab, number>>({ event: 0, investigation: 0, trust: 0 })
  const idOf = (t: PanelTab, kind: 'tab' | 'panel') => `${uid}-${kind}-${t}`

  useLayoutEffect(() => { const el = panelRefs.current[tab]; if (el) el.scrollTop = tops.current[tab] }, [tab])

  const go = (to: PanelTab) => { onTab(to); tabRefs.current[to]?.focus() }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = ORDER.indexOf(tab)
    let next: PanelTab | null = null
    if (e.key === 'ArrowRight') next = ORDER[(at + 1) % ORDER.length]
    else if (e.key === 'ArrowLeft') next = ORDER[(at + ORDER.length - 1) % ORDER.length]
    else if (e.key === 'Home') next = ORDER[0]
    else if (e.key === 'End') next = ORDER[ORDER.length - 1]
    if (!next) return
    e.preventDefault()
    go(next)
  }

  const bodies: Record<PanelTab, ReactNode> = { event, investigation, trust }
  return <div className="panel flex min-w-0 flex-col max-h-[75vh] min-[1100px]:max-h-[calc(100vh-1.5rem)]">
    <div role="tablist" aria-label="Inspector and lenses" className="flex shrink-0 border-b border-outline-variant bg-surface-container" onKeyDown={onKeyDown}>
      {ORDER.map(t => {
        const selected = t === tab
        const extra = suffix?.[t]
        return <button key={t} ref={el => { tabRefs.current[t] = el }} type="button" role="tab" id={idOf(t, 'tab')} aria-label={extra ? `${NAME[t]} · ${extra}` : undefined} aria-selected={selected} aria-controls={idOf(t, 'panel')} tabIndex={selected ? 0 : -1}
          className={'min-w-0 flex-1 border-b-2 px-2 py-2 text-center text-body-s  focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-info ' +
            (selected ? 'border-primary bg-surface-container font-semibold text-on-surface' : 'border-transparent text-on-surface-variant hover:bg-surface-container-high')}
          onClick={() => onTab(t)}>{NAME[t]}{extra && <span className="block text-body-s font-normal text-on-surface-variant">{extra}</span>}</button>
      })}
    </div>
    {tab !== 'event' && <div className="flex h-9 shrink-0 items-center gap-2 border-b border-outline-variant bg-surface-container-high px-3 text-body-s text-on-surface">
      {summary
        ? <div role="group" aria-label="Selected event" className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0 flex-1 truncate" title={`${summary.id}, ${summary.severity}, ${summary.service}, ${summary.time}: ${summary.message}`}><b className="text-on-surface">Selected:</b> <code className="text-body-s text-info">{summary.id}</code> {summary.severity}, {summary.service}, {summary.time}: {summary.message}</span>
          <button type="button" className="shrink-0 rounded-xs border border-outline-variant bg-surface-container-high px-2 py-1 text-body-s text-on-surface focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-info"
            onClick={() => go('event')}>Open full inspector</button></div>
        : <span className="text-on-surface-variant">No event selected. Pick one on the canvas or click a cited id; it shows here.</span>}
    </div>}
    {ORDER.map(t => <div key={t} ref={el => { panelRefs.current[t] = el }} role="tabpanel" id={idOf(t, 'panel')} aria-labelledby={idOf(t, 'tab')} hidden={t !== tab}
      onScroll={e => { tops.current[t] = e.currentTarget.scrollTop }} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">{bodies[t]}</div>)}
  </div>
}
