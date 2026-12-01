'use client'
import { AnimatePresence, motion, StampIn, useReducedMotion, type Tone } from '@/components/motion'
import { Check, Copy, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { easeOut } from '@/lib/theme'
import type { OutcomeKind } from '@/lib/outcome'

export type { Tone }
export const toneText: Record<Tone, string> = {
  proof: 'text-proof', claim: 'text-claim', judge: 'text-judge', danger: 'text-danger', success: 'text-success', info: 'text-info', neutral: 'text-neutral',
}
export const toneSoft: Record<Tone, string> = {
  proof: 'bg-proof-soft', claim: 'bg-claim-soft', judge: 'bg-judge-soft', danger: 'bg-danger-soft', success: 'bg-success-soft', info: 'bg-info-soft', neutral: 'bg-neutral-soft',
}
export const toneBorder: Record<Tone, string> = {
  proof: 'border-proof/40', claim: 'border-claim/40', judge: 'border-judge/40', danger: 'border-danger/40', success: 'border-success/40', info: 'border-info/40', neutral: 'border-neutral/40',
}
export const toneGlow: Record<Tone, string> = {
  proof: 'shadow-glow-proof', claim: 'shadow-glow-claim', judge: 'shadow-glow-judge', danger: 'shadow-glow-danger', success: 'shadow-glow-proof', info: 'shadow-glow-proof', neutral: '',
}
const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' ')

export function Badge({ tone = 'neutral', children, className, glow }: { tone?: Tone; children: ReactNode; className?: string; glow?: boolean }) {
  return <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', toneSoft[tone], toneText[tone], toneBorder[tone], glow && toneGlow[tone], className)}>{children}</span>
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'judge'; icon?: ReactNode }
export function Button({ variant = 'ghost', icon, className, children, type = 'button', ...rest }: BtnProps) {
  const base = 'inline-flex items-center justify-center gap-2 rounded-[10px] px-4 py-2 text-[13px] font-medium transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-40'
  const v = variant === 'primary'
    ? 'bg-proof text-[#04201c] hover:-translate-y-px hover:shadow-glow-proof'
    : variant === 'judge' ? 'bg-judge text-[#2a1c02] hover:-translate-y-px hover:shadow-glow-judge'
    : 'border border-hairline bg-surface-2 text-fg hover:border-proof/50 hover:bg-surface-3'
  return <button type={type} className={cx(base, v, className)} {...rest}>{icon}{children}</button>
}

/** Raised surface with a glass top edge. */
export function Card({ children, className, tone, glow }: { children: ReactNode; className?: string; tone?: Tone; glow?: boolean }) {
  return <div className={cx('rounded-2xl border bg-surface-1 shadow-edge', tone ? toneBorder[tone] : 'border-hairline', glow && tone && toneGlow[tone], className)}>{children}</div>
}

/** Numbered teal pill attached to a claim. */
export function Footnote({ n, onClick, onHover, active, tone = 'proof', delay = 0, label }:
  { n: number; onClick?: () => void; onHover?: (on: boolean) => void; active?: boolean; tone?: Tone; delay?: number; label?: string }) {
  const reduce = useReducedMotion()
  const cls = cx('mx-0.5 inline-flex min-w-[1.5rem] -translate-y-[0.35em] items-center justify-center rounded-full border px-1.5 align-baseline font-mono text-xs leading-5 transition-shadow',
    toneSoft[tone], toneText[tone], toneBorder[tone], active && toneGlow[tone], onClick && 'cursor-pointer hover:shadow-glow-proof')
  const common = { className: cls, 'aria-label': label ?? `Evidence ${n}`, initial: reduce ? false as const : { scale: 0, opacity: 0 }, animate: { scale: 1, opacity: 1 },
    transition: { type: 'spring' as const, stiffness: 500, damping: 18, delay }, onMouseEnter: () => onHover?.(true), onMouseLeave: () => onHover?.(false) }
  return onClick ? <motion.button type="button" onClick={onClick} onFocus={() => onHover?.(true)} onBlur={() => onHover?.(false)} {...common}>{n}</motion.button>
    : <motion.span {...common}>{n}</motion.span>
}

export type StampKind = OutcomeKind
const stampTone: Record<StampKind, Tone> = { proven: 'success', declined: 'success', nocause: 'neutral', wrong: 'danger', guessing: 'danger', ranout: 'neutral', unscored: 'neutral', undetermined: 'neutral', pending: 'neutral' }
/** Rotated, double-bordered verdict label that stamps down. */
export function Stamp({ kind, children, size = 'md', delay = 0, animate = true, className }: { kind: StampKind; children: ReactNode; size?: 'sm' | 'md' | 'lg'; delay?: number; animate?: boolean; className?: string }) {
  const tone = stampTone[kind]
  const sz = size === 'lg' ? 'px-6 py-3 text-2xl' : size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-4 py-2 text-base'
  const body = <div className={cx('relative inline-block rounded-md border-2 font-semibold uppercase tracking-[.14em]', toneText[tone], toneBorder[tone].replace('/40', ''), sz, className)}
    style={{ outline: '1px solid currentColor', outlineOffset: 3, background: 'color-mix(in srgb, currentColor 6%, transparent)' }} role="img">{children}</div>
  return animate ? <StampIn delay={delay}>{body}</StampIn> : <div style={{ display: 'inline-block', transform: 'rotate(-4deg)' }}>{body}</div>
}

/** Evidence text that supports a claim gets a teal highlighter sweep, on hover or when `active` first becomes true. */
export function Highlighter({ children, active, className }: { children: ReactNode; active?: boolean; className?: string }) {
  const [hover, setHover] = useState(false)
  const on = hover || !!active
  return <span className={cx('relative inline', className)} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
    <span aria-hidden className="absolute inset-x-0 bottom-0 top-[12%] -z-0 origin-left rounded-sm bg-proof/25 transition-transform duration-700 ease-out" style={{ transform: `scaleX(${on ? 1 : 0})` }} />
    <span className="relative">{children}</span>
  </span>
}

export function Tooltip({ content, children, className }: { content: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return <span className={cx('relative inline-flex', className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} aria-describedby={open ? id : undefined}>
    {children}
    <AnimatePresence>{open && <motion.span id={id} role="tooltip" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.15 }}
      className="absolute bottom-full left-1/2 z-50 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-hairline bg-surface-3 px-2.5 py-1.5 text-xs text-fg shadow-edge">{content}</motion.span>}</AnimatePresence>
  </span>
}

/** Human label visible; the raw id lives in a tooltip with a copy button. */
export function IdChip({ label, id, className }: { label: string; id: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(id); setCopied(true); setTimeout(() => setCopied(false), 1400) } catch { /* clipboard unavailable */ } }
  return <Tooltip className={className} content={<span className="inline-flex items-center gap-2"><code className="font-mono">{id}</code>
    <button type="button" onClick={copy} aria-label="Copy id" className="text-proof">{copied ? <Check size={13} /> : <Copy size={13} />}</button></span>}>
    <button type="button" onClick={copy} className="rounded-md border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-xs text-fg-2 hover:border-proof/50">{label}</button>
  </Tooltip>
}

/** Slide-in drawer from the right. Closes on Escape or backdrop click. */
export function Drawer({ open, onClose, title, children, width = 520 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  return <AnimatePresence>{open && <>
    <motion.div key="scrim" className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
    <motion.aside key="drawer" role="dialog" aria-modal="true" aria-label={title} className="fixed right-0 top-0 z-50 flex h-full max-w-full flex-col border-l border-hairline bg-surface-1 shadow-edge"
      style={{ width }} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: 0.35, ease: easeOut }}>
      <header className="flex items-center justify-between border-b border-hairline px-5 py-4"><h2 className="font-display text-2xl">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-fg-2 hover:text-fg"><X size={18} /></button></header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
    </motion.aside></>}</AnimatePresence>
}

/** Centered dialog (used for confirmations such as activate / roll back). */
export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  return <AnimatePresence>{open && <motion.div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
    <motion.div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()} initial={{ y: 16, scale: 0.97 }} animate={{ y: 0, scale: 1 }} exit={{ y: 16, scale: 0.97 }} transition={{ duration: 0.25, ease: easeOut }}
      className="w-full max-w-md rounded-2xl border border-hairline bg-surface-1 p-6 shadow-edge"><h2 className="mb-3 font-display text-2xl">{title}</h2>{children}</motion.div></motion.div>}</AnimatePresence>
}

const field = 'w-full rounded-[10px] border border-hairline bg-surface-2 px-3 py-2 text-[13px] text-fg placeholder:text-fg-3 transition-colors focus:border-proof focus:outline-none disabled:opacity-50'
export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) { return <input className={cx(field, className)} {...p} /> }
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(field, 'appearance-none bg-[length:12px] bg-[right_10px_center] bg-no-repeat pr-8', className)}
    style={{ backgroundImage: "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23a1a1aa' stroke-width='2'><path d='m6 9 6 6 6-6'/></svg>\")" }} {...p}>{children}</select>
}
/** Local date-time input. Value is the browser's `datetime-local` string. */
export function DateTimeInput({ className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) { return <input type="datetime-local" className={cx(field, 'font-mono [color-scheme:dark]', className)} {...p} /> }

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-shimmer rounded-lg bg-[linear-gradient(90deg,var(--color-surface-2)_25%,var(--color-surface-3)_50%,var(--color-surface-2)_75%)] bg-[length:200%_100%]', className)} />
}

export function EmptyState({ title, children, icon, action, tone = 'neutral' }: { title: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode; tone?: Tone }) {
  return <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: easeOut }}
    className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-hairline px-6 py-12 text-center">
    {icon && <motion.div animate={{ y: [0, -4, 0] }} transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }} className={cx('grid size-12 place-items-center rounded-full', toneSoft[tone], toneText[tone])}>{icon}</motion.div>}
    <h3 className="font-display text-2xl">{title}</h3>
    {children && <p className="max-w-md text-[13px] text-fg-2">{children}</p>}
    {action}
  </motion.div>
}

/** Small helper: run `fn` once the element has been visible. */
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
