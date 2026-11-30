'use client'

import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react'
import { SEVERITY_ORDER, type Severity } from './xrayModel'
import { DEFAULT_FILTERS, SEVERITY_STYLE, isDefaultFilter, type FilterState } from './xrayView'

type Props = {
  state: FilterState
  onChange: (next: FilterState) => void
  services: readonly string[]
  /** Severities present in the loaded evidence. */
  severities: readonly Severity[]
  kinds: readonly string[]
  rangeError: string | null
  shown: number
  total: number
  /** Whether the filter controls are shown. The state lives in the screen, so it survives re-renders and incident reloads. */
  open: boolean
  onOpenChange: (open: boolean) => void
}

const inputCls = 'rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#9fe3ff]'
const chipCls = (on: boolean) => 'rounded-full border px-2.5 py-1 text-[11px] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#9fe3ff] motion-reduce:transition-none ' +
  (on ? 'border-[#3d6f86] bg-[#1b3140] text-[#c9ecff]' : 'border-[#2d3b4b] bg-transparent text-[#7d92a6] line-through')

const toggle = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])

export function FilterBar({ state, onChange, services, severities, kinds, rangeError, shown, total, open, onOpenChange }: Props) {
  const set = (patch: Partial<FilterState>) => onChange({ ...state, ...patch })
  const ordered = SEVERITY_ORDER.filter(s => severities.includes(s))
  const active = (state.from ? 1 : 0) + (state.to ? 1 : 0) + (state.kind ? 1 : 0) + state.hiddenServices.length + state.hiddenSeverities.length
  return <form className="flex flex-col gap-2 border-b border-[#27384b] px-5 py-2 text-xs max-[639px]:px-3" aria-label="Filters" onSubmit={e => e.preventDefault()}>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="inline-flex items-center gap-1.5 rounded border border-[#34495d] bg-[#0f1824] px-2.5 py-1 text-[11.5px] text-[#d6e6f2] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#9fe3ff]"
        aria-expanded={open} aria-controls="xray-filter-body" onClick={() => onOpenChange(!open)}>
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}Filters{active > 0 ? ` (${active} active)` : ''}</button>
      <button type="button" className="ghost !px-2.5 !py-1 text-[11px] disabled:opacity-40" disabled={isDefaultFilter(state)} onClick={() => onChange(DEFAULT_FILTERS)}><RotateCcw size={13} aria-hidden />Reset filters</button>
      <span className="ml-auto text-[11px] text-[#8ea2b4]" role="status">{shown} of {total} loaded events match</span>
    </div>
    {rangeError && <p className="text-[11px] text-[#f4b6b7]" role="alert">{rangeError}</p>}
    {open && <div id="xray-filter-body" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <label className="flex flex-col gap-0.5">From (UTC)<input type="datetime-local" step={1} className={inputCls} value={state.from} onChange={e => set({ from: e.target.value })} aria-invalid={!!rangeError} /></label>
        <label className="flex flex-col gap-0.5">To (UTC)<input type="datetime-local" step={1} className={inputCls} value={state.to} onChange={e => set({ to: e.target.value })} aria-invalid={!!rangeError} /></label>
        <label className="flex flex-col gap-0.5">Evidence kind<select className={inputCls} value={state.kind} onChange={e => set({ kind: e.target.value })}>
          <option value="">all kinds</option>{kinds.map(k => <option key={k} value={k}>{k}</option>)}</select></label>
        <div className="flex flex-wrap items-center gap-1.5 pb-0.5" role="group" aria-label="Severities">
          <span className="text-[#8ea2b4]">Severity</span>
          {ordered.map(s => <button key={s} type="button" className={chipCls(!state.hiddenSeverities.includes(s))} aria-pressed={!state.hiddenSeverities.includes(s)}
            onClick={() => set({ hiddenSeverities: toggle(state.hiddenSeverities, s) })}><span aria-hidden style={{ color: SEVERITY_STYLE[s].color }}>● </span>{SEVERITY_STYLE[s].label}</button>)}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Services">
        <span className="w-16 text-[#8ea2b4]">Services</span>
        {services.map(s => <button key={s} type="button" className={chipCls(!state.hiddenServices.includes(s))} aria-pressed={!state.hiddenServices.includes(s)}
          onClick={() => set({ hiddenServices: toggle(state.hiddenServices, s) })}>{s}</button>)}
      </div>
      <p className="text-[10.5px] text-[#7d92a6]">The time range applies to events with a timestamp and also sets the visible time axis. Events without a timestamp are not affected by it.</p>
    </div>}
  </form>
}
