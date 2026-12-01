'use client'
/** Shared motion primitives. Durations: 200-350ms for UI, 600-900ms for story moments. All respect prefers-reduced-motion. */
import { animate, motion, useInView, useMotionValue, useReducedMotion, useTransform, type HTMLMotionProps } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { easeOut } from '@/lib/theme'

export { AnimatePresence, LayoutGroup, motion, useInView, useReducedMotion, useScroll, useSpring, useTransform, useMotionValue, animate } from 'motion/react'

export type Tone = 'proof' | 'claim' | 'judge' | 'danger' | 'success' | 'info' | 'neutral'

/** Fade in and rise slightly. `story` uses the slower cinematic timing. */
export function FadeUp({ children, delay = 0, story = false, y = 12, className, ...rest }:
  { children: ReactNode; delay?: number; story?: boolean; y?: number; className?: string } & Omit<HTMLMotionProps<'div'>, 'children'>) {
  const reduce = useReducedMotion()
  return <motion.div className={className} initial={reduce ? false : { opacity: 0, y }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: story ? 0.75 : 0.3, delay, ease: easeOut }} {...rest}>{children}</motion.div>
}

/** Fade in when the element first scrolls into view (chapter reveals). */
export function Reveal({ children, delay = 0, y = 24, once = true, className, amount = 0.2 }:
  { children: ReactNode; delay?: number; y?: number; once?: boolean; className?: string; amount?: number }) {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once, amount })
  return <motion.div ref={ref} className={className} initial={reduce ? false : { opacity: 0, y }}
    animate={inView || reduce ? { opacity: 1, y: 0 } : { opacity: 0, y }} transition={{ duration: 0.7, delay, ease: easeOut }}>{children}</motion.div>
}

/** Children rise in one after another. Wrap each child in `StaggerItem`, or pass plain children to have them wrapped. */
export function StaggerList({ children, gap = 0.07, delay = 0, className, as = 'div' }:
  { children: ReactNode[] | ReactNode; gap?: number; delay?: number; className?: string; as?: 'div' | 'ul' | 'ol' }) {
  const reduce = useReducedMotion()
  const Tag = motion[as] as typeof motion.div
  const items = Array.isArray(children) ? children : [children]
  return <Tag className={className} initial={reduce ? false : 'hidden'} animate="show"
    variants={{ hidden: {}, show: { transition: { staggerChildren: gap, delayChildren: delay } } }}>
    {items.map((c, i) => <StaggerItem key={i} as={as === 'div' ? 'div' : 'li'}>{c}</StaggerItem>)}
  </Tag>
}
export function StaggerItem({ children, className, as = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'li' }) {
  const Tag = motion[as] as typeof motion.div
  return <Tag className={className} variants={{ hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: easeOut } } }}>{children}</Tag>
}

/** Animated number. Counts from `from` (default 0) to `value`. */
export function CountUp({ value, from = 0, duration = 0.9, decimals = 0, className, onDone }:
  { value: number; from?: number; duration?: number; decimals?: number; className?: string; onDone?: () => void }) {
  const reduce = useReducedMotion()
  const mv = useMotionValue(reduce ? value : from)
  const text = useTransform(mv, v => v.toFixed(decimals))
  useEffect(() => {
    if (reduce) { mv.set(value); onDone?.(); return }
    const c = animate(mv, value, { duration, ease: easeOut, onComplete: onDone })
    return () => c.stop()
  }, [value, duration, reduce, mv, onDone])
  return <motion.span className={className}>{text}</motion.span>
}

/** SVG path that draws itself. Place inside an <svg>. */
export function DrawLine({ d, stroke, strokeWidth = 2, delay = 0, duration = 0.9, className, fill = 'none', opacity = 1 }:
  { d: string; stroke: string; strokeWidth?: number; delay?: number; duration?: number; className?: string; fill?: string; opacity?: number }) {
  const reduce = useReducedMotion()
  return <motion.path d={d} stroke={stroke} strokeWidth={strokeWidth} fill={fill} strokeLinecap="round" strokeLinejoin="round" className={className} opacity={opacity}
    initial={reduce ? false : { pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity }} transition={{ duration, delay, ease: easeOut }} />
}

const toneVar: Record<Tone, string> = {
  proof: 'var(--color-proof)', claim: 'var(--color-claim)', judge: 'var(--color-judge)', danger: 'var(--color-danger)',
  success: 'var(--color-success)', info: 'var(--color-info)', neutral: 'var(--color-neutral)',
}
/** Soft glow that pulses once (or repeatedly) around its child. Used for evidence lighting up. */
export function Pulse({ children, tone = 'proof', active = true, repeat = false, className }:
  { children: ReactNode; tone?: Tone; active?: boolean; repeat?: boolean; className?: string }) {
  const reduce = useReducedMotion()
  const c = toneVar[tone]
  const glow = `0 0 0 1px color-mix(in srgb, ${c} 55%, transparent), 0 0 22px color-mix(in srgb, ${c} 35%, transparent)`
  return <motion.span className={className} style={{ display: 'inline-block', borderRadius: 8 }}
    animate={active && !reduce ? { boxShadow: ['0 0 0 0 transparent', glow, repeat ? '0 0 0 0 transparent' : glow] } : { boxShadow: active ? glow : '0 0 0 0 transparent' }}
    transition={{ duration: 1.1, repeat: repeat ? Infinity : 0, ease: 'easeOut' }}>{children}</motion.span>
}

/** Stamp-down: scale 1.4 -> 1 with a small bounce and a brief ink-spread shadow. */
export function StampIn({ children, delay = 0, rotate = -4, className, onDone }:
  { children: ReactNode; delay?: number; rotate?: number; className?: string; onDone?: () => void }) {
  const reduce = useReducedMotion()
  return <motion.div className={className} style={{ display: 'inline-block', transformOrigin: 'center' }}
    initial={reduce ? { rotate } : { opacity: 0, scale: 1.4, rotate: rotate - 6 }}
    animate={{ opacity: 1, scale: [1.4, 0.94, 1], rotate }}
    transition={{ duration: reduce ? 0 : 0.55, delay, ease: easeOut, times: [0, 0.65, 1] }} onAnimationComplete={onDone}>
    {children}
    {!reduce && <motion.span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit]"
      initial={{ boxShadow: '0 0 0 0 rgba(255,255,255,0.35)', opacity: 1 }} animate={{ boxShadow: '0 0 40px 18px rgba(255,255,255,0)', opacity: 0 }}
      transition={{ duration: 0.7, delay: delay + 0.3 }} />}
  </motion.div>
}

/** Words fade in one after another. */
export function WordReveal({ text, className, delay = 0, gap = 0.06 }: { text: string; className?: string; delay?: number; gap?: number }) {
  const reduce = useReducedMotion()
  const words = text.split(' ')
  return <span className={className} aria-label={text}>
    {words.map((w, i) => <motion.span key={i} aria-hidden className={'inline-block whitespace-pre' + (/^v\d+\b/.test(w) ? ' font-sans font-medium' : '')}
      initial={reduce ? false : { opacity: 0, y: 8, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.5, delay: delay + i * gap, ease: easeOut }}>{w}{i < words.length - 1 ? ' ' : ''}</motion.span>)}
  </span>
}

/** Types text out character by character once `start` is true. */
export function Typewriter({ text, start = true, speed = 22, className, onDone }: { text: string; start?: boolean; speed?: number; className?: string; onDone?: () => void }) {
  const reduce = useReducedMotion()
  const [n, setN] = useState(reduce ? text.length : 0)
  useEffect(() => {
    if (reduce) { setN(text.length); return }
    if (!start) { setN(0); return }
    setN(0)
    const t = setInterval(() => setN(v => {
      if (v >= text.length) { clearInterval(t); onDone?.(); return v }
      return v + 1
    }), speed)
    return () => clearInterval(t)
  }, [text, start, speed, reduce, onDone])
  return <span className={className} aria-label={text}><span aria-hidden>{text.slice(0, n)}</span>
    {n < text.length && <span aria-hidden className="ml-px inline-block h-[1em] w-[2px] translate-y-[2px] bg-proof" />}</span>
}

/** Bar that fills to `value` (0..1). */
export function FillBar({ value, tone = 'proof', delay = 0, className, height = 6 }: { value: number; tone?: Tone; delay?: number; className?: string; height?: number }) {
  const reduce = useReducedMotion()
  const v = Math.max(0, Math.min(1, value))
  return <div className={'overflow-hidden rounded-full bg-surface-3 ' + (className ?? '')} style={{ height }} role="presentation">
    <motion.div className="h-full rounded-full" style={{ background: toneVar[tone] }} initial={reduce ? false : { width: 0 }} animate={{ width: `${v * 100}%` }} transition={{ duration: 0.9, delay, ease: easeOut }} />
  </div>
}
