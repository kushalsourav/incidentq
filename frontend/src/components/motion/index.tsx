'use client'
/** Shared motion primitives on Material 3 tokens: emphasized decelerate for entrances, short 50-200 ms, medium 250-400 ms, long 450-600 ms. All respect prefers-reduced-motion. */
import { animate, motion, useInView, useMotionValue, useReducedMotion as useSystemReducedMotion, useTransform, type HTMLMotionProps } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { dur, ease } from '@/lib/theme'

export { AnimatePresence, LayoutGroup, motion, useInView, useScroll, useSpring, useTransform, useMotionValue, animate } from 'motion/react'
/** True when the person asked for reduced motion. It is false on the server and on the first client render, and the real value is read after mount, so server and client
 *  markup match (the initial animation styles no longer differ between them and React no longer warns about hydration). */
export function useReducedMotion(): boolean {
  const system = useSystemReducedMotion()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return mounted && !!system
}


/** Fade in and rise slightly. `story` uses the slower cinematic timing. */
export function FadeUp({ children, delay = 0, story = false, y = 12, className, ...rest }:
  { children: ReactNode; delay?: number; story?: boolean; y?: number; className?: string } & Omit<HTMLMotionProps<'div'>, 'children'>) {
  const reduce = useReducedMotion()
  return <motion.div className={className} initial={reduce ? false : { opacity: 0, y }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: story ? dur.long2 : dur.medium2, delay, ease: ease.decelerate }} {...rest}>{children}</motion.div>
}

/** Fade in when the element first scrolls into view (chapter reveals). */
export function Reveal({ children, delay = 0, y = 24, once = true, className, amount = 0.2 }:
  { children: ReactNode; delay?: number; y?: number; once?: boolean; className?: string; amount?: number }) {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once, amount })
  return <motion.div ref={ref} className={className} initial={reduce ? false : { opacity: 0, y }}
    animate={inView || reduce ? { opacity: 1, y: 0 } : { opacity: 0, y }} transition={{ duration: dur.long1, delay, ease: ease.decelerate }}>{children}</motion.div>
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
  return <Tag className={className} variants={{ hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: dur.medium2, ease: ease.decelerate } } }}>{children}</Tag>
}

/** Animated number. Counts from `from` (default 0) to `value`. */
export function CountUp({ value, from = 0, duration = dur.long4, decimals = 0, className, onDone }:
  { value: number; from?: number; duration?: number; decimals?: number; className?: string; onDone?: () => void }) {
  const reduce = useReducedMotion()
  const mv = useMotionValue(reduce ? value : from)
  const text = useTransform(mv, v => v.toFixed(decimals))
  useEffect(() => {
    if (reduce) { mv.set(value); onDone?.(); return }
    const c = animate(mv, value, { duration, ease: ease.decelerate, onComplete: onDone })
    return () => c.stop()
  }, [value, duration, reduce, mv, onDone])
  return <motion.span className={className}>{text}</motion.span>
}

/** SVG path that draws itself. Place inside an <svg>. */
export function DrawLine({ d, stroke, strokeWidth = 2, delay = 0, duration = dur.long4, className, fill = 'none', opacity = 1 }:
  { d: string; stroke: string; strokeWidth?: number; delay?: number; duration?: number; className?: string; fill?: string; opacity?: number }) {
  const reduce = useReducedMotion()
  return <motion.path d={d} stroke={stroke} strokeWidth={strokeWidth} fill={fill} strokeLinecap="round" strokeLinejoin="round" className={className} opacity={opacity}
    initial={reduce ? false : { pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity }} transition={{ duration, delay, ease: ease.decelerate }} />
}

/** Words fade in one after another. */
export function WordReveal({ text, className, delay = 0, gap = 0.06 }: { text: string; className?: string; delay?: number; gap?: number }) {
  const reduce = useReducedMotion()
  const words = text.split(' ')
  return <span className={className} aria-label={text}>
    {words.map((w, i) => <motion.span key={i} aria-hidden className={'inline-block whitespace-pre' + (/^v\d+\b/.test(w) ? ' font-sans font-medium' : '')}
      initial={reduce ? false : { opacity: 0, y: 8, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: dur.long1, delay: delay + i * gap, ease: ease.decelerate }}>{w}{i < words.length - 1 ? ' ' : ''}</motion.span>)}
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
    {n < text.length && <span aria-hidden className="ml-px inline-block h-[1em] w-[2px] translate-y-[2px] bg-primary" />}</span>
}

/** Determinate bar that fills to `value` (0..1). */
export function FillBar({ value, tone = 'primary', delay = 0, className, height = 4 }: { value: number; tone?: 'primary' | 'success' | 'error' | 'tertiary' | 'warning'; delay?: number; className?: string; height?: number }) {
  const reduce = useReducedMotion()
  const v = Math.max(0, Math.min(1, value))
  const bg = { primary: 'bg-primary', success: 'bg-success', error: 'bg-error', tertiary: 'bg-tertiary', warning: 'bg-warning' }[tone]
  return <div className={'overflow-hidden rounded-full bg-surface-container-highest ' + (className ?? '')} style={{ height }} role="presentation">
    <motion.div className={'h-full rounded-full ' + bg} initial={reduce ? false : { width: 0 }} animate={{ width: `${v * 100}%` }} transition={{ duration: dur.long4, delay, ease: ease.decelerate }} />
  </div>
}
