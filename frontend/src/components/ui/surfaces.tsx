'use client'
/**
 * Material 3 surfaces and inputs: dialog, side sheet, bottom sheet, banner, snackbar, menu, outlined text field, search bar, select,
 * tabs, vertical stepper, slider, switch, checkbox, data table, empty state, verdict indicator and footnote token.
 */
import { Children, isValidElement, useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from '@/components/motion'
import { dur, ease } from '@/lib/theme'
import { stopTip, type OutcomeKind } from '@/lib/outcome'
import { cx, IconButton, type Tone, toneContainer } from './core'
import { Check, ChevronDown, Icon, Search, X } from './icons'

// ---------- dialog and sheets ----------
function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
}
/** Modal dialog, extra-large shape. */
export function Dialog({ open, onClose, title, icon, children, actions }: { open: boolean; onClose: () => void; title: string; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  useEscape(open, onClose)
  return <AnimatePresence>{open && <motion.div className="fixed inset-0 z-50 grid place-items-center bg-scrim/32 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: dur.medium1 }} onClick={onClose}>
    <motion.div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()} initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}
      className="max-h-[85vh] w-full max-w-[560px] overflow-y-auto rounded-xl bg-surface-container-high p-6 elev-3">
      {icon && <div className="mb-4 text-secondary">{icon}</div>}
      <h2 className="m-0 mb-4 text-headline-s text-on-surface">{title}</h2>
      <div className="text-body-m text-on-surface-variant">{children}</div>
      {actions && <div className="mt-6 flex flex-wrap justify-end gap-2">{actions}</div>}
    </motion.div></motion.div>}</AnimatePresence>
}
/** Modal side sheet (right), large-radius leading corners. `Drawer` is the older name. */
export function SideSheet({ open, onClose, title, children, width = 520 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  useEscape(open, onClose)
  return <AnimatePresence>{open && <>
    <motion.div key="scrim" className="fixed inset-0 z-40 bg-scrim/32" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
    <motion.aside key="sheet" role="dialog" aria-modal="true" aria-label={title} style={{ width }} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: dur.medium3, ease: ease.emphasized }}
      className="fixed right-0 top-0 z-50 flex h-full max-w-full flex-col rounded-l-xl bg-surface-container-low elev-3">
      <header className="flex items-center justify-between gap-4 px-6 py-4"><h2 className="m-0 text-title-l text-on-surface">{title}</h2><IconButton icon={<X />} label="Close" onClick={onClose} /></header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">{children}</div>
    </motion.aside></>}</AnimatePresence>
}
export const Drawer = SideSheet
export function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEscape(open, onClose)
  return <AnimatePresence>{open && <>
    <motion.div key="scrim" className="fixed inset-0 z-40 bg-scrim/32" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
    <motion.section key="sheet" role="dialog" aria-modal="true" aria-label={title} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ duration: dur.medium3, ease: ease.emphasized }}
      className="fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-xl bg-surface-container-low p-6 elev-3"><div className="mx-auto mb-4 h-1 w-8 rounded-full bg-outline-variant" /><h2 className="m-0 mb-4 text-title-l">{title}</h2>{children}</motion.section></>}</AnimatePresence>
}

// ---------- banner and snackbar ----------
export function Banner({ open = true, icon, children, actions }: { open?: boolean; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return <AnimatePresence initial={false}>{open && <motion.div role="region" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: dur.medium3, ease: ease.emphasized }} className="overflow-hidden">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-surface-container-high px-4 py-3">{icon && <span className="shrink-0 text-primary">{icon}</span>}
      <span className="min-w-0 flex-1 text-body-m text-on-surface max-[600px]:basis-[calc(100%-3rem)]">{children}</span>{actions && <span className="flex gap-2">{actions}</span>}</div></motion.div>}</AnimatePresence>
}
export function Snackbar({ open, message, action, onClose }: { open: boolean; message: string; action?: ReactNode; onClose: () => void }) {
  useEffect(() => { if (!open) return; const t = window.setTimeout(onClose, 4000); return () => window.clearTimeout(t) }, [open, onClose])
  return <AnimatePresence>{open && <motion.div role="status" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}
    className="fixed bottom-4 left-1/2 z-[70] flex min-w-[240px] -translate-x-1/2 items-center gap-4 rounded-xs bg-inverse-surface px-4 py-3 text-body-m text-inverse-on-surface elev-3">
    <span className="flex-1">{message}</span>{action}<button type="button" aria-label="Dismiss" onClick={onClose}><X size={18} /></button></motion.div>}</AnimatePresence>
}

// ---------- menu and select ----------
/** Menu: extra-small shape, surface-container, elevation 2. Items are `{ value, label }`. */
export function Menu({ items, value, onSelect, open, onClose, className }: { items: { value: string; label: ReactNode; icon?: ReactNode; disabled?: boolean }[]; value?: string; onSelect: (v: string) => void; open: boolean; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  useEffect(() => {
    if (!open) return
    setActive(Math.max(0, items.findIndex(i => i.value === value)))
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose() }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [open, items, value, onClose])
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => (a + 1) % items.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => (a - 1 + items.length) % items.length) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const it = items[active]; if (it && !it.disabled) { onSelect(it.value); onClose() } }
    else if (e.key === 'Escape') onClose()
  }
  return <AnimatePresence>{open && <motion.div ref={ref} role="listbox" tabIndex={-1} autoFocus onKeyDown={key} initial={{ opacity: 0, scaleY: 0.9 }} animate={{ opacity: 1, scaleY: 1 }} exit={{ opacity: 0 }} transition={{ duration: dur.short4, ease: ease.decelerate }} style={{ transformOrigin: 'top' }}
    className={cx('absolute left-0 top-full z-50 mt-1 max-h-72 min-w-full overflow-y-auto rounded-xs bg-surface-container py-2 outline-none elev-2', className)}>
    {items.map((it, i) => <button key={it.value} type="button" role="option" aria-selected={it.value === value} aria-disabled={it.disabled || undefined} disabled={it.disabled} onClick={() => { onSelect(it.value); onClose() }} onMouseEnter={() => setActive(i)}
      className={cx('state-layer flex h-12 w-full items-center gap-3 whitespace-nowrap px-3 text-left text-body-l disabled:cursor-not-allowed disabled:opacity-40', it.value === value ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface', i === active && !it.disabled && 'bg-on-surface/8')}>
      {it.icon}<span className="flex-1">{it.label}</span>{it.value === value && <Check size={18} />}</button>)}
  </motion.div>}</AnimatePresence>
}

const FIELD = 'h-14 w-full rounded-xs border border-outline bg-transparent px-4 text-body-l text-on-surface outline-none transition-colors hover:border-on-surface focus:border-2 focus:border-primary disabled:opacity-40'
/** Outlined text field with a floating label. */
export function TextField({ label, className, id, error, helper, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: boolean; helper?: string }) {
  const gen = useId(); const fid = id ?? gen
  return <div className={cx('relative', className)}>
    <input id={fid} placeholder=" " className={cx(FIELD, 'peer pt-2', error && 'border-error')} {...rest} />
    <label htmlFor={fid} className="pointer-events-none absolute left-3 top-4 bg-surface px-1 text-body-l text-on-surface-variant transition-all duration-200 peer-focus:-top-2 peer-focus:text-body-s peer-focus:text-primary peer-[:not(:placeholder-shown)]:-top-2 peer-[:not(:placeholder-shown)]:text-body-s">{label}</label>
    {helper && <div className={cx('mt-1 px-4 text-body-s', error ? 'text-error' : 'text-on-surface-variant')}>{helper}</div>}
  </div>
}
/** Plain bordered input for dense forms and legacy call sites. */
export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) { return <input className={cx(FIELD, 'h-10', className)} {...p} /> }
export function DateTimeInput({ className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) { return <input type="datetime-local" className={cx(FIELD, 'h-10 font-mono', className)} {...p} /> }
/** Search bar: full shape, surface-container-high. */
export function SearchBar({ value, onChange, placeholder = 'Search', label = 'Search', className }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string; className?: string }) {
  return <div className={cx('flex h-12 items-center gap-3 rounded-full bg-surface-container-high px-4 focus-within:outline focus-within:outline-2 focus-within:outline-primary', className)}>
    <Search size={24} className="text-on-surface-variant" /><input aria-label={label} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent text-body-l text-on-surface outline-none placeholder:text-on-surface-variant" />
    {value && <IconButton icon={<X size={20} />} label="Clear" onClick={() => onChange('')} className="-mr-2 size-8" />}</div>
}
/**
 * Outlined select that opens an M3 menu. Takes <option> children and an onChange that receives `{ target: { value } }`, so the older native-select call sites keep working.
 */
export function Select({ className, children, value, onChange, 'aria-label': ariaLabel, label, disabled, id }: {
  className?: string; children: ReactNode; value?: string; onChange?: (e: ChangeEvent<HTMLSelectElement>) => void; 'aria-label'?: string; label?: string; disabled?: boolean; id?: string
}) {
  const [open, setOpen] = useState(false)
  const items = useMemo(() => Children.toArray(children).filter((c): c is ReactElement<{ value?: string; children?: ReactNode; disabled?: boolean }> => isValidElement(c)).map(c => ({ value: String(c.props.value ?? ''), label: c.props.children as ReactNode, disabled: !!c.props.disabled })), [children])
  const current = items.find(i => i.value === (value ?? ''))
  const onClose = useCallback(() => setOpen(false), [])
  return <div className={cx('relative', className)}>
    <button type="button" id={id} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel ?? label} disabled={disabled} onClick={() => setOpen(o => !o)}
      className={cx('state-layer flex h-10 w-full items-center justify-between gap-2 rounded-xs border border-outline px-3 text-left text-body-m text-on-surface disabled:opacity-40')}>
      <span className="truncate">{current?.label ?? label ?? ''}</span><ChevronDown size={20} className={cx('shrink-0 text-on-surface-variant transition-transform duration-200', open && 'rotate-180')} /></button>
    <Menu open={open} onClose={onClose} items={items} value={value ?? ''} onSelect={v => onChange?.({ target: { value: v } } as unknown as ChangeEvent<HTMLSelectElement>)} />
  </div>
}
/** Filter chip that opens a menu (toolbar filters). */
export function MenuChip({ label, value, options, onChange, icon }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; icon?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const onClose = useCallback(() => setOpen(false), [])
  const sel = options.find(o => o.value === value && o.value !== '')
  return <div className="relative">
    <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}
      className={cx('state-layer inline-flex h-8 items-center gap-2 rounded-sm px-3 text-label-l', sel ? 'bg-secondary-container text-on-secondary-container' : 'border border-outline-variant text-on-surface-variant')}>
      {sel ? <Check size={18} /> : icon}<span>{sel ? sel.label : label}</span><ChevronDown size={18} /></button>
    <Menu open={open} onClose={onClose} items={[{ value: '', label: `Any ${label.toLowerCase()}` }, ...options]} value={value} onSelect={onChange} />
  </div>
}

// ---------- tabs, stepper, slider, switch ----------
export function Tabs<T extends string>({ items, value, onChange, variant = 'primary', ariaLabel }: { items: { value: T; label: string; icon?: ReactNode }[]; value: T; onChange: (v: T) => void; variant?: 'primary' | 'secondary'; ariaLabel: string }) {
  return <div role="tablist" aria-label={ariaLabel} className="flex overflow-x-auto border-b border-outline-variant">
    {items.map(t => { const on = t.value === value
      return <button key={t.value} role="tab" aria-selected={on} type="button" onClick={() => onChange(t.value)} className={cx('state-layer relative flex h-12 min-w-24 shrink-0 items-center justify-center gap-2 whitespace-nowrap px-4 text-title-s', variant === 'primary' && 'flex-col h-16 gap-0', on ? 'text-primary' : 'text-on-surface-variant')}>
        {t.icon}{t.label}{on && <motion.span layoutId={`tab-ind-${ariaLabel}`} className={cx('absolute bottom-0 left-4 right-4 h-[3px] bg-primary', variant === 'primary' ? 'rounded-t-full' : '')} transition={{ duration: dur.medium2, ease: ease.emphasized }} />}</button> })}
  </div>
}
export type StepState = 'done' | 'current' | 'upcoming' | 'locked'
export function VerticalStepper({ steps, onSelect, ariaLabel = 'Steps' }: { steps: { id: string; label: string; supporting?: string; state: StepState }[]; onSelect?: (id: string) => void; ariaLabel?: string }) {
  return <ol aria-label={ariaLabel} className="m-0 list-none p-0">
    {steps.map((s, i) => <li key={s.id} className="relative flex gap-4 pb-6 last:pb-0">
      {i < steps.length - 1 && <span aria-hidden className={cx('absolute left-3 top-8 h-[calc(100%-2rem)] w-px', s.state === 'done' ? 'bg-primary' : 'bg-outline-variant')} />}
      <span className={cx('z-10 grid size-6 shrink-0 place-items-center rounded-full text-label-s', s.state === 'done' ? 'bg-primary text-on-primary' : s.state === 'current' ? 'bg-primary text-on-primary' : 'border border-outline text-on-surface-variant')}>
        {s.state === 'done' ? <Check size={16} /> : s.state === 'locked' ? <Icon name="lock" size={14} /> : i + 1}</span>
      <button type="button" aria-current={s.state === 'current' ? 'step' : undefined} onClick={() => onSelect?.(s.id)} className="state-layer -mt-1 min-w-0 flex-1 rounded-sm px-2 py-1 text-left">
        <span className={cx('block text-title-s', s.state === 'upcoming' || s.state === 'locked' ? 'text-on-surface-variant' : 'text-on-surface')}>{s.label}</span>{s.supporting && <span className="block text-body-s text-on-surface-variant">{s.supporting}</span>}</button>
    </li>)}
  </ol>
}
/** Slider with one tick mark per discrete step. */
export function Slider({ min, max, value, onChange, label, ticks = true, disabled }: { min: number; max: number; value: number; onChange: (v: number) => void; label: string; ticks?: boolean; disabled?: boolean }) {
  const n = max - min
  const pct = n === 0 ? 0 : ((value - min) / n) * 100
  return <div className="relative flex h-10 items-center">
    <div className="relative h-1 w-full rounded-full bg-surface-container-highest"><div className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-200" style={{ width: `${pct}%` }} />
      {ticks && n > 0 && n <= 40 && Array.from({ length: n + 1 }, (_, i) => <span key={i} aria-hidden className={cx('absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full', i <= value - min ? 'bg-on-primary' : 'bg-on-surface-variant')} style={{ left: `${(i / n) * 100}%` }} />)}</div>
    <span aria-hidden className="pointer-events-none absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary elev-1 transition-[left] duration-200" style={{ left: `${pct}%` }} />
    <input type="range" aria-label={label} min={min} max={max} step={1} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
  </div>
}
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={cx('relative h-8 w-13 shrink-0 rounded-full border-2 transition-colors duration-200', checked ? 'border-primary bg-primary' : 'border-outline bg-surface-container-highest')} style={{ width: 52 }}>
    <span className={cx('absolute top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full transition-all duration-200', checked ? 'left-6 bg-on-primary text-primary' : 'left-1 size-4 bg-outline')}>{checked && <Check size={16} />}</span></button>
}
export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return <button type="button" role="checkbox" aria-checked={checked} onClick={onChange} className="state-layer flex w-full items-start gap-3 rounded-sm px-2 py-2 text-left">
    <span className={cx('mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-xs border-2 transition-colors', checked ? 'border-primary bg-primary text-on-primary' : 'border-on-surface-variant')}>{checked && <Check size={14} />}</span>
    <span className={cx('text-body-l', checked ? 'text-on-surface-variant line-through' : 'text-on-surface')}>{label}</span></button>
}

// ---------- data table ----------
export type Column<T> = { key: string; header: ReactNode; numeric?: boolean; width?: string; render: (row: T) => ReactNode }
/** Data table: sticky header, 52 px rows, numeric columns right-aligned, row hover state layer, pagination footer. */
export function DataTable<T>({ columns, rows, getKey, onRowClick, pageSize = 10, empty, ariaLabel }: { columns: Column<T>[]; rows: T[]; getKey: (r: T) => string; onRowClick?: (r: T) => void; pageSize?: number; empty?: ReactNode; ariaLabel: string }) {
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  useEffect(() => { if (page >= pages) setPage(0) }, [pages, page])
  const shown = rows.slice(page * pageSize, page * pageSize + pageSize)
  return <div className="overflow-hidden rounded-md border border-outline-variant">
    <div className="overflow-x-auto"><table aria-label={ariaLabel} className="w-full border-collapse text-left">
      <thead className="sticky top-0 bg-surface-container"><tr>{columns.map(c => <th key={c.key} style={{ width: c.width }} className={cx('h-12 px-4 text-title-s text-on-surface', c.numeric && 'text-right')}>{c.header}</th>)}</tr></thead>
      <tbody>{shown.length === 0 ? <tr><td colSpan={columns.length} className="px-4 py-8 text-center text-body-m text-on-surface-variant">{empty ?? 'Nothing to show.'}</td></tr>
        : shown.map(r => <tr key={getKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx('h-[52px] transition-colors hover:bg-surface-container border-t border-outline-variant', onRowClick && 'cursor-pointer')}>
          {columns.map(c => <td key={c.key} className={cx('px-4 py-2 align-middle text-body-m text-on-surface', c.numeric && 'text-right tabular-nums')}>{c.render(r)}</td>)}</tr>)}</tbody></table></div>
    {rows.length > pageSize && <div className="flex items-center justify-end gap-4 border-t border-outline-variant px-4 py-2 text-body-s text-on-surface-variant">
      <span>{page * pageSize + 1}-{Math.min(rows.length, (page + 1) * pageSize)} of {rows.length}</span>
      <IconButton icon={<Icon name="chevron_left" />} label="Previous page" disabled={page === 0} onClick={() => setPage(p => p - 1)} />
      <IconButton icon={<Icon name="chevron_right" />} label="Next page" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)} /></div>}
  </div>
}

// ---------- empty state ----------
export function EmptyState({ title, children, icon, action, tone = 'neutral' }: { title: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode; tone?: Tone | 'danger' }) {
  const t = tone === 'danger' ? 'error' : tone
  return <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium3, ease: ease.decelerate }} className="flex flex-col items-center gap-3 rounded-md border border-outline-variant px-6 py-12 text-center">
    {icon && <div className={cx('grid size-14 place-items-center rounded-full', toneContainer[t])}>{icon}</div>}
    <h3 className="m-0 text-title-l text-on-surface">{title}</h3>
    {children && <p className="m-0 max-w-md text-body-m text-on-surface-variant">{children}</p>}{action}</motion.div>
}

// ---------- verdict indicator ----------
const VERDICT: Record<OutcomeKind, { icon: string; tone: Tone; word: string }> = {
  proven: { icon: 'verified', tone: 'success', word: 'Proven' },
  declined: { icon: 'verified', tone: 'success', word: 'Correctly declined' },
  nocause: { icon: 'help', tone: 'neutral', word: 'No cause found' },
  wrong: { icon: 'gpp_bad', tone: 'error', word: 'Wrong cause' },
  guessing: { icon: 'gpp_bad', tone: 'error', word: 'Caught guessing' },
  ranout: { icon: 'timer_off', tone: 'neutral', word: 'Stopped without an answer' },
  unscored: { icon: 'help', tone: 'neutral', word: 'Not scored' },
  undetermined: { icon: 'help', tone: 'neutral', word: 'Not enough evidence' },
  pending: { icon: 'schedule', tone: 'neutral', word: 'Not investigated' },
}
export type StampKind = OutcomeKind
/**
 * The outcome of an investigation as a tonal container with a leading symbol and a label ("Proven · 91").
 * `size="sm"` is chip size, `lg` a card header. `tone` overrides the colour (the warning style for "Proven, with unsupported claims").
 */
export function Verdict({ kind, children, size = 'sm', tone, animate = true, delay = 0, className }: { kind: OutcomeKind; children?: ReactNode; size?: 'sm' | 'lg'; tone?: Tone; animate?: boolean; delay?: number; className?: string }) {
  const reduce = useReducedMotion()
  const v = VERDICT[kind]
  return <motion.span role="img" title={kind === 'ranout' ? stopTip(typeof children === 'string' ? children : '') : undefined} aria-label={typeof children === 'string' ? children : v.word} initial={animate && !reduce ? { opacity: 0, scale: 0.92 } : false} animate={{ opacity: 1, scale: 1 }} transition={{ duration: dur.medium4, delay, ease: ease.decelerate }}
    className={cx('inline-flex items-center gap-2 whitespace-nowrap rounded-sm', size === 'lg' ? 'h-14 rounded-md px-4 text-title-l' : 'h-8 px-3 text-label-l', toneContainer[tone ?? v.tone], className)}>
    <Icon name={tone === 'warning' ? 'rule' : v.icon} size={size === 'lg' ? 28 : 18} fill />{children ?? v.word}</motion.span>
}
export const verdictWord = (k: OutcomeKind) => VERDICT[k].word
export const verdictMeta = (k: OutcomeKind) => VERDICT[k]

// ---------- footnote token ----------
/** Small assist-chip-style token "[1]" attached to a claim. */
export function Footnote({ n, onClick, onHover, active, tone = 'primary', label }: { n: number; onClick?: () => void; onHover?: (on: boolean) => void; active?: boolean; tone?: Tone | 'proof' | 'danger' | 'neutral'; delay?: number; label?: string }) {
  const t: Tone = tone === 'proof' ? 'primary' : tone === 'danger' ? 'error' : (tone as Tone)
  const cls = cx('mx-0.5 inline-flex h-5 min-w-6 -translate-y-px items-center justify-center rounded-sm px-1 align-baseline text-label-s', toneContainer[t === 'neutral' ? 'neutral' : t], active && 'ring-2 ring-primary', onClick && 'state-layer cursor-pointer')
  const props = { className: cls, 'aria-label': label ?? `Evidence ${n}`, onMouseEnter: () => onHover?.(true), onMouseLeave: () => onHover?.(false) }
  return onClick ? <button type="button" onClick={onClick} onFocus={() => onHover?.(true)} onBlur={() => onHover?.(false)} {...props}>[{n}]</button> : <span {...props}>[{n}]</span>
}

/** Log-line text that supports a claim, shown as a quoted block. */
export function Quote({ children }: { children: ReactNode }) { return <span className="block rounded-xs bg-surface-container-highest px-2 py-1 font-mono text-body-s text-on-surface">{children}</span> }
