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
    <div role="tablist" aria-label="Inspector and lenses" className="flex shrink-0 border-b border-[#27384b] bg-[#101a27]" onKeyDown={onKeyDown}>
      {ORDER.map(t => {
        const selected = t === tab
        const extra = suffix?.[t]
        return <button key={t} ref={el => { tabRefs.current[t] = el }} type="button" role="tab" id={idOf(t, 'tab')} aria-label={extra ? `${NAME[t]} · ${extra}` : undefined} aria-selected={selected} aria-controls={idOf(t, 'panel')} tabIndex={selected ? 0 : -1}
          className={'min-w-0 flex-1 border-b-2 px-2 py-2 text-center text-[12px] leading-tight focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#9fe3ff] ' +
            (selected ? 'border-[#8fe0bb] bg-[#141d2a] font-semibold text-[#e8f1f8]' : 'border-transparent text-[#9daebe] hover:bg-[#162433]')}
          onClick={() => onTab(t)}>{NAME[t]}{extra && <span className="block text-[10.5px] font-normal text-[#9daebe]">{extra}</span>}</button>
      })}
    </div>
    {tab !== 'event' && <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[#27384b] bg-[#162433] px-3 text-[11.5px] text-[#c9d6e4]">
      {summary
        ? <div role="group" aria-label="Selected event" className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0 flex-1 truncate" title={`${summary.id}, ${summary.severity}, ${summary.service}, ${summary.time}: ${summary.message}`}><b className="text-[#e8f1f8]">Selected:</b> <code className="text-[10.5px] text-[#9fe3ff]">{summary.id}</code> {summary.severity}, {summary.service}, {summary.time}: {summary.message}</span>
          <button type="button" className="shrink-0 rounded border border-[#3d6f86] bg-[#1b3140] px-2 py-1 text-[11px] text-[#c9ecff] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#9fe3ff]"
            onClick={() => go('event')}>Open full inspector</button></div>
        : <span className="text-[#8ea2b4]">No event selected. Pick one on the canvas or click a cited id; it shows here.</span>}
    </div>}
    {ORDER.map(t => <div key={t} ref={el => { panelRefs.current[t] = el }} role="tabpanel" id={idOf(t, 'panel')} aria-labelledby={idOf(t, 'tab')} hidden={t !== tab}
      onScroll={e => { tops.current[t] = e.currentTarget.scrollTop }} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">{bodies[t]}</div>)}
  </div>
}
