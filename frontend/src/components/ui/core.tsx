'use client'
/**
 * Material 3 core: buttons, icon buttons, chips, segmented buttons, cards, lists, dividers, badges, tooltips, progress.
 * Colour comes only from role utilities (bg-primary, text-on-surface-variant, ...); shape from the 4/8/12/16/28/full scale; interaction from state layers.
 */
import { useEffect, useId, useRef, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from '@/components/motion'
import { ease, dur } from '@/lib/theme'
import { Check, Copy, Icon, X } from './icons'

export const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' ')
export type Tone = 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'info' | 'neutral'
/** Container + content colours per tone: a tonal surface and the text on it. */
export const toneContainer: Record<Tone, string> = {
  primary: 'bg-primary-container text-on-primary-container', secondary: 'bg-secondary-container text-on-secondary-container', tertiary: 'bg-tertiary-container text-on-tertiary-container',
  success: 'bg-success-container text-on-success-container', warning: 'bg-warning-container text-on-warning-container', error: 'bg-error-container text-on-error-container',
  info: 'bg-info-container text-on-info-container', neutral: 'bg-surface-container-highest text-on-surface-variant',
}
export const toneText: Record<Tone, string> = {
  primary: 'text-primary', secondary: 'text-secondary', tertiary: 'text-tertiary', success: 'text-success', warning: 'text-warning', error: 'text-error', info: 'text-info', neutral: 'text-on-surface-variant',
}

// ---------- buttons ----------
type Variant = 'filled' | 'tonal' | 'outlined' | 'text' | 'elevated'
const BTN: Record<Variant, string> = {
  filled: 'bg-primary text-on-primary',
  tonal: 'bg-secondary-container text-on-secondary-container',
  outlined: 'border border-outline text-primary',
  text: 'text-primary px-3',
  elevated: 'bg-surface-container-low text-primary elev-1',
}
type BtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { variant?: Variant | 'primary' | 'ghost' | 'judge'; icon?: ReactNode; trailingIcon?: ReactNode; children?: ReactNode }
const LEGACY: Record<string, Variant> = { primary: 'filled', ghost: 'outlined', judge: 'tonal' }
export function Button({ variant = 'outlined', icon, trailingIcon, className, children, type = 'button', ...rest }: BtnProps) {
  const v = (LEGACY[variant] ?? variant) as Variant
  return <button type={type} className={cx('state-layer inline-flex h-10 items-center justify-center gap-2 rounded-full text-label-l transition-shadow duration-200 disabled:cursor-not-allowed disabled:opacity-40', v === 'text' ? 'px-3' : icon ? 'pl-4 pr-6' : 'px-6', BTN[v], className)} {...rest}>
    {icon}{children}{trailingIcon}</button>
}
export function LinkButton({ variant = 'outlined', icon, className, children, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children'> & { href: string; variant?: Variant; icon?: ReactNode; children?: ReactNode }) {
  return <Link className={cx('state-layer inline-flex h-10 items-center justify-center gap-2 rounded-full text-label-l no-underline hover:no-underline', icon ? 'pl-4 pr-6' : 'px-6', BTN[variant], className)} {...rest}>{icon}{children}</Link>
}
type IconBtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { icon: ReactNode; label: string; variant?: 'standard' | 'filled' | 'tonal' | 'outlined'; selected?: boolean }
const IBTN = { standard: 'text-on-surface-variant', filled: 'bg-primary text-on-primary', tonal: 'bg-secondary-container text-on-secondary-container', outlined: 'border border-outline text-on-surface-variant' }
export function IconButton({ icon, label, variant = 'standard', selected, className, type = 'button', ...rest }: IconBtnProps) {
  return <button type={type} aria-label={label} title={label} aria-pressed={selected} className={cx('state-layer grid size-10 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed disabled:opacity-40', selected && variant === 'standard' ? 'text-primary' : IBTN[variant], className)} {...rest}>{icon}</button>
}
/** Floating action button: use for the one main action of a page. */
export function Fab({ icon, label, extended, className, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { icon: ReactNode; label: string; extended?: boolean }) {
  return <button type="button" aria-label={label} className={cx('state-layer elev-3 inline-flex h-14 items-center justify-center gap-3 rounded-lg bg-primary-container text-on-primary-container', extended ? 'px-4' : 'w-14', className)} {...rest}>{icon}{extended && <span className="text-label-l">{label}</span>}</button>
}

// ---------- chips ----------
export function Chip({ variant = 'assist', selected, icon, onClick, onRemove, children, className, title, href }: {
  variant?: 'assist' | 'filter' | 'input' | 'suggestion'; selected?: boolean; icon?: ReactNode; onClick?: () => void; onRemove?: () => void; children: ReactNode; className?: string; title?: string; href?: string
}) {
  const body = cx('state-layer inline-flex h-8 max-w-full items-center gap-2 rounded-sm text-label-l', icon || (variant === 'filter' && selected) ? 'pl-2 pr-3' : 'px-3',
    selected ? 'bg-secondary-container text-on-secondary-container' : 'border border-outline-variant text-on-surface-variant', (onClick || href) ? 'cursor-pointer' : 'cursor-default', className)
  const inner = <>{variant === 'filter' && selected ? <Check size={18} /> : icon}<span className="truncate">{children}</span>{variant === 'input' && onRemove && <button type="button" aria-label="Remove" onClick={e => { e.stopPropagation(); onRemove() }} className="-mr-1 grid place-items-center"><X size={16} /></button>}</>
  if (href) return <Link href={href} title={title} className={cx(body, 'no-underline hover:no-underline')}>{inner}</Link>
  if (onClick) return <button type="button" title={title} aria-pressed={variant === 'filter' ? !!selected : undefined} onClick={onClick} className={body}>{inner}</button>
  return <span title={title} className={body}>{inner}</span>
}

// ---------- segmented button ----------
export function SegmentedButton<T extends string>({ options, value, onChange, ariaLabel, className }: { options: { value: T; label: string; count?: number | string; icon?: ReactNode }[]; value: T; onChange: (v: T) => void; ariaLabel: string; className?: string }) {
  return <div role="group" aria-label={ariaLabel} className={cx('inline-flex h-10 overflow-hidden rounded-full border border-outline', className)}>
    {options.map((o, i) => { const on = o.value === value
      return <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(o.value)}
        className={cx('state-layer flex items-center gap-2 px-4 text-label-l transition-colors duration-200', i > 0 && 'border-l border-outline', on ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface')}>
        {on ? <Check size={18} /> : o.icon}{o.label}{o.count !== undefined && o.count !== '' && <span className="text-on-surface-variant">{o.count}</span>}</button> })}
  </div>
}

// ---------- cards ----------
export function Card({ variant = 'outlined', children, className, large, onClick, as: As = 'div' }: { variant?: 'elevated' | 'filled' | 'outlined'; children: ReactNode; className?: string; large?: boolean; onClick?: () => void; as?: 'div' | 'section' | 'article' }) {
  const v = variant === 'elevated' ? 'bg-surface-container-low elev-1' : variant === 'filled' ? 'bg-surface-container-highest' : 'bg-surface border border-outline-variant'
  return <As onClick={onClick} className={cx('rounded-md', v, large ? 'p-6' : 'p-4', className)}>{children}</As>
}
export function CardHeader({ overline, title, supporting, trailing, leading }: { overline?: ReactNode; title: ReactNode; supporting?: ReactNode; trailing?: ReactNode; leading?: ReactNode }) {
  return <div className="flex items-start gap-4">{leading}<div className="min-w-0 flex-1">
    {overline && <div className="text-label-m text-on-surface-variant">{overline}</div>}
    <div className="text-title-m text-on-surface">{title}</div>{supporting && <div className="text-body-m text-on-surface-variant">{supporting}</div>}</div>{trailing}</div>
}
export function CardActions({ children }: { children: ReactNode }) { return <div className="mt-4 flex flex-wrap items-center justify-end gap-2">{children}</div> }
export function Divider({ className, inset }: { className?: string; inset?: boolean }) { return <hr className={cx('m-0 h-px border-0 bg-outline-variant', inset && 'ml-4', className)} /> }

// ---------- lists ----------
export function ListItem({ overline, headline, supporting, leading, trailing, selected, onClick, href, className, lines = 2 }: {
  overline?: ReactNode; headline: ReactNode; supporting?: ReactNode; leading?: ReactNode; trailing?: ReactNode; selected?: boolean; onClick?: () => void; href?: string; className?: string; lines?: 1 | 2 | 3
}) {
  const cls = cx('state-layer flex w-full items-start gap-4 px-4 py-3 text-left', lines === 1 ? 'min-h-14 items-center' : '', selected ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface', (onClick || href) ? 'cursor-pointer' : '', className)
  const inner = <>{leading && <span className="mt-0.5 shrink-0 text-on-surface-variant">{leading}</span>}
    <span className="min-w-0 flex-1">{overline && <span className="block text-label-s text-on-surface-variant">{overline}</span>}<span className="block text-body-l">{headline}</span>{supporting && <span className="block text-body-m text-on-surface-variant">{supporting}</span>}</span>
    {trailing && <span className="shrink-0 text-label-m text-on-surface-variant">{trailing}</span>}</>
  if (href) return <Link href={href} className={cx(cls, 'no-underline hover:no-underline')}>{inner}</Link>
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={selected} className={cls}>{inner}</button>
  return <div className={cls}>{inner}</div>
}

// ---------- badges and status labels ----------
/** Tonal status label (non-interactive). `Badge` keeps the older call sites. */
export function Badge({ tone = 'neutral', children, className, icon }: { tone?: Tone | 'proof' | 'claim' | 'judge' | 'danger'; children: ReactNode; className?: string; glow?: boolean; icon?: ReactNode }) {
  const t = ({ proof: 'primary', claim: 'tertiary', judge: 'warning', danger: 'error' } as Record<string, Tone>)[tone] ?? (tone as Tone)
  return <span className={cx('inline-flex h-6 items-center gap-1 rounded-sm px-2 text-label-m', toneContainer[t], className)}>{icon}{children}</span>
}
export function CountBadge({ count, className }: { count: number | string; className?: string }) {
  return <span className={cx('inline-grid h-4 min-w-4 place-items-center rounded-full bg-error px-1 text-label-s text-on-error', className)}>{count}</span>
}

// ---------- tooltips ----------
/** Plain tooltip: inverse-surface, body-s. */
export function Tooltip({ content, children, className }: { content: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return <span className={cx('relative inline-flex', className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} aria-describedby={open ? id : undefined}>
    {children}
    <AnimatePresence>{open && <motion.span id={id} role="tooltip" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: dur.short2 }}
      className="absolute bottom-full left-1/2 z-50 mb-1 max-w-[280px] -translate-x-1/2 rounded-xs bg-inverse-surface px-2 py-1 text-center text-body-s text-inverse-on-surface">{content}</motion.span>}</AnimatePresence>
  </span>
}
/** Rich tooltip: surface-container, elevation 2, optional title and actions. */
export function RichTooltip({ title, children, trigger, open, onOpenChange }: { title?: ReactNode; children: ReactNode; trigger: ReactNode; open: boolean; onOpenChange: (o: boolean) => void }) {
  return <span className="relative inline-block" onMouseLeave={() => onOpenChange(false)}>
    <span onMouseEnter={() => onOpenChange(true)} onFocus={() => onOpenChange(true)} onBlur={() => onOpenChange(false)}>{trigger}</span>
    <AnimatePresence>{open && <motion.span role="tooltip" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: dur.short3, ease: ease.decelerate }}
      className="absolute left-1/2 top-full z-40 mt-1 block w-[320px] max-w-[80vw] -translate-x-1/2 rounded-md bg-surface-container p-4 text-left text-body-m text-on-surface-variant elev-2">
      {title && <span className="mb-1 block text-title-s text-on-surface">{title}</span>}{children}</motion.span>}</AnimatePresence>
  </span>
}

/** Human label visible; the raw id sits in a tooltip with a copy button. */
export function IdChip({ label, id, className }: { label: string; id: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(id); setCopied(true); setTimeout(() => setCopied(false), 1400) } catch { /* clipboard unavailable */ } }
  return <Tooltip className={className} content={<span className="inline-flex items-center gap-2"><code className="font-mono">{id}</code><button type="button" onClick={copy} aria-label="Copy id">{copied ? <Check size={14} /> : <Copy size={14} />}</button></span>}>
    <Chip variant="assist" onClick={copy} className="font-mono">{label}</Chip></Tooltip>
}

// ---------- progress ----------
export function LinearProgress({ value, indeterminate, tone = 'primary', className, label }: { value?: number; indeterminate?: boolean; tone?: 'primary' | 'success' | 'error' | 'tertiary' | 'warning'; className?: string; label?: string }) {
  const reduce = useReducedMotion()
  const bar = { primary: 'bg-primary', success: 'bg-success', error: 'bg-error', tertiary: 'bg-tertiary', warning: 'bg-warning' }[tone]
  const v = Math.max(0, Math.min(1, value ?? 0))
  return <div role="progressbar" aria-label={label} aria-valuenow={indeterminate ? undefined : Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100} className={cx('relative h-1 w-full overflow-hidden rounded-full bg-surface-container-highest', className)}>
    {indeterminate ? <motion.div className={cx('absolute inset-y-0 w-1/3 rounded-full', bar)} animate={{ left: ['-35%', '100%'] }} transition={{ duration: 1.4, repeat: Infinity, ease: ease.emphasized }} />
      : <motion.div className={cx('h-full rounded-full', bar)} initial={reduce ? false : { width: 0 }} animate={{ width: `${v * 100}%` }} transition={{ duration: dur.long2, ease: ease.decelerate }} />}
  </div>
}
export function CircularProgress({ value, size = 96, stroke = 8, marker, children, tone = 'primary' }: { value: number; size?: number; stroke?: number; marker?: number | null; children?: ReactNode; tone?: 'primary' | 'success' | 'error' | 'warning' }) {
  const reduce = useReducedMotion()
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, v = Math.max(0, Math.min(1, value))
  const col = { primary: 'var(--md-sys-color-primary)', success: 'var(--md-sys-color-success)', error: 'var(--md-sys-color-error)', warning: 'var(--md-sys-color-warning)' }[tone]
  const ang = marker == null ? null : (Math.max(0, Math.min(1, marker)) * 2 * Math.PI) - Math.PI / 2
  return <div className="relative inline-grid place-items-center" style={{ width: size, height: size }} role="progressbar" aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100}>
    <svg width={size} height={size} className="-rotate-90" style={{ overflow: 'visible' }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--md-sys-color-surface-container-highest)" strokeWidth={stroke} />
      <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={col} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} initial={reduce ? false : { strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - v) }} transition={{ duration: dur.long4, ease: ease.decelerate }} />
    </svg>
    {ang != null && <span aria-hidden className="absolute h-3 w-0.5 rounded-full bg-error" style={{ left: size / 2 + (r) * Math.cos(ang) - 1, top: size / 2 + r * Math.sin(ang) - 6, transform: `rotate(${(ang * 180) / Math.PI + 90}deg)` }} />}
    <div className="absolute inset-0 grid place-items-center">{children}</div>
  </div>
}

// ---------- misc ----------
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-pulse rounded-sm bg-surface-container-high', className)} />
}
export function useFirstVisible<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect() } }, { threshold: 0.3 })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  return { ref, seen }
}
export { Icon }
