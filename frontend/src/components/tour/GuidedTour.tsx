'use client'
import { Sparkles, X } from 'lucide-react'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { AnimatePresence, motion } from '@/components/motion'
import { Button } from '@/components/ui'
import { FEATURED_CASES } from '@/config/featured'
import { caseKind } from '@/lib/cases'
import { easeOut, palette } from '@/lib/theme'

const KEY = 'incidentiq-tour'
export const TOUR_EVENT = 'iiq:tour'
export type TourAction = { action: 'play'; speed: number } | { action: 'race' } | { action: 'start' }
const storage = {
  get: () => { try { return window.localStorage.getItem(KEY) } catch { return null } },
  set: (v: string) => { try { window.localStorage.setItem(KEY, v) } catch { /* storage unavailable: the tour just shows again next time */ } },
}
export const emitTour = (a: TourAction) => window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: a }))

type Step = { target: string; chapter: string; title: string; text: string; before?: () => void; after?: () => void }
type Rect = { x: number; y: number; w: number; h: number }

function useTourCase() {
  const { incidents } = useApp()
  return useMemo(() => {
    const featured = FEATURED_CASES.map(id => incidents.find(i => i.id === id)).find(Boolean)
    return featured ?? incidents.find(i => caseKind(i) === 'real') ?? incidents.find(i => i.id === 'sample_checkout') ?? incidents[0] ?? null
  }, [incidents])
}

export function GuidedTour() {
  const router = useRouter()
  const pathname = usePathname() ?? '/'
  const { loaded, connected } = useApp()
  const tourCase = useTourCase()
  const [offer, setOffer] = useState(false)
  const [running, setRunning] = useState(false)
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null)
  const real = tourCase ? caseKind(tourCase) === 'real' : false
  const caseId = tourCase?.id

  const steps = useMemo<Step[]>(() => [
    { target: '[data-tour="title"]', chapter: 'alert', title: real ? 'This is a real AWS incident' : 'This is a training incident', text: real ? 'Real service metrics from the public PetShop dataset. Here is what users felt and what the signals did.' : 'A controlled case with a known answer, built to test the investigator. Here is what users felt and what the signals did.' },
    { target: '[data-tour="stage"]', chapter: 'investigation', title: 'Watch the AI investigate', text: 'This replays a saved run at double speed. The purple dot is where the investigator is looking.', before: () => emitTour({ action: 'play', speed: 2 }) },
    { target: '[data-tour="verdict"]', chapter: 'verdict', title: 'Every claim has proof', text: 'The numbered pills are evidence lines. Hover one to read the original log, click to see where it was found.', before: () => window.setTimeout(() => { const el = document.querySelector('[data-tour="verdict"] button[aria-label^="Evidence"]'); el?.classList.add('animate-pulse-ring'); window.setTimeout(() => el?.classList.remove('animate-pulse-ring'), 3500) }, 900) },
    { target: '[data-tour="stamp"]', chapter: 'cross-examination', title: 'An independent judge checks it', text: 'Plain code, not another AI, tests each claim against the saved steps and stamps the result.' },
    { target: '[data-tour="race"]', chapter: 'getting-better', title: 'And it gets better', text: 'Two versions of the investigator replay the same case side by side.', before: () => window.setTimeout(() => emitTour({ action: 'race' }), 600) },
  ], [real])

  // offer the tour once, on the Cases page, when data is ready
  useEffect(() => { if (loaded && connected && tourCase && pathname === '/' && !running && storage.get() !== 'done') setOffer(true); else if (pathname !== '/') setOffer(false) }, [loaded, connected, tourCase, pathname, running])
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent<TourAction>).detail?.action === 'start') begin() }
    window.addEventListener(TOUR_EVENT, h)
    return () => window.removeEventListener(TOUR_EVENT, h)
  })

  const finish = useCallback(() => { storage.set('done'); setRunning(false); setOffer(false); setRect(null) }, [])
  const begin = () => {
    if (!caseId) return
    setOffer(false); setI(0); setRunning(true)
    if (!pathname.startsWith(`/case/${encodeURIComponent(caseId)}`)) router.push(`/case/${encodeURIComponent(caseId)}`)
  }

  // go to the current step: scroll, run its action, then follow the target's box
  const step = steps[i]
  const lastKey = useRef('')
  useEffect(() => {
    if (!running || !step || !pathname.startsWith('/case/')) return
    let stop = false
    const key = `${i}:${pathname}`
    const first = lastKey.current !== key
    lastKey.current = key
    let tries = 0
    const find = () => {
      if (stop) return
      const el = document.querySelector(step.target) as HTMLElement | null
      if (!el) { if (tries++ < 60) window.setTimeout(find, 250); return }
      if (first) { el.scrollIntoView({ behavior: 'smooth', block: step.chapter === 'investigation' || step.chapter === 'getting-better' ? 'center' : 'center' }); step.before?.() }
    }
    window.setTimeout(find, 350)
    const measure = window.setInterval(() => {
      const el = document.querySelector(step.target) as HTMLElement | null
      if (!el) return
      const r = el.getBoundingClientRect()
      setRect(prev => (prev && Math.abs(prev.x - r.left) < 1 && Math.abs(prev.y - r.top) < 1 && Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1 ? prev : { x: r.left, y: r.top, w: r.width, h: r.height }))
    }, 120)
    return () => { stop = true; window.clearInterval(measure) }
  }, [running, i, step, pathname])

  useEffect(() => {
    if (!running) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(); if (e.key === 'ArrowRight') setI(n => Math.min(steps.length - 1, n + 1)) ; if (e.key === 'ArrowLeft') setI(n => Math.max(0, n - 1)) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [running, finish, steps.length])

  const pad = 12
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth, vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const hole = rect ? { x: Math.max(8, rect.x - pad), y: Math.max(8, rect.y - pad), w: Math.min(vw - 16, rect.w + pad * 2), h: Math.min(vh - 16, Math.max(40, rect.h + pad * 2)) } : null
  const below = hole ? hole.y + hole.h + 230 < vh : true
  const cardX = hole ? Math.min(Math.max(16, hole.x), Math.max(16, vw - 376)) : 16
  const cardY = hole ? (below ? hole.y + hole.h + 14 : Math.max(70, hole.y - 190)) : 90

  return <>
    <AnimatePresence>{offer && !running && <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.4, ease: easeOut, delay: 1.2 }}
      className="fixed bottom-5 right-5 z-40 w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl border border-proof/40 bg-surface-2 p-4 shadow-glow-proof" role="dialog" aria-label="Guided tour">
      <div className="mb-1 flex items-center gap-2 font-display text-[22px]"><Sparkles size={16} className="text-proof" />New here?</div>
      <p className="mb-3 mt-0 text-[13px] text-fg-2">Take a one-minute tour of a real investigation, from the alert to the judge&apos;s verdict.</p>
      <div className="flex gap-2"><Button variant="primary" onClick={begin}>Start the tour</Button><Button onClick={finish}>No thanks</Button></div>
    </motion.div>}</AnimatePresence>

    <AnimatePresence>{running && step && <motion.div key="tour" className="pointer-events-none fixed inset-0 z-[60]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <svg className="absolute inset-0 size-full" aria-hidden>
        <defs><mask id="tour-mask"><rect width="100%" height="100%" fill="white" />
          {hole && <motion.rect rx={16} fill="black" initial={false} animate={{ x: hole.x, y: hole.y, width: hole.w, height: hole.h }} transition={{ type: 'spring', stiffness: 160, damping: 24 }} />}</mask></defs>
        <rect width="100%" height="100%" fill="rgba(5,5,7,.72)" mask="url(#tour-mask)" />
        {hole && <motion.rect rx={16} fill="none" stroke={palette.proof} strokeWidth={2} initial={false} animate={{ x: hole.x, y: hole.y, width: hole.w, height: hole.h }} transition={{ type: 'spring', stiffness: 160, damping: 24 }} style={{ filter: 'drop-shadow(0 0 12px rgba(45,212,191,.7))' }} />}
      </svg>
      <motion.div key={i} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0, left: cardX, top: cardY }} transition={{ duration: 0.4, ease: easeOut }}
        className="pointer-events-auto absolute w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl border border-proof/40 bg-surface-2 p-4 shadow-glow-proof" style={{ left: cardX, top: cardY }} role="dialog" aria-label="Guided tour">
        <div className="mb-1 flex items-start justify-between gap-2"><span className="font-mono text-xs text-proof">{i + 1} of {steps.length}</span>
          <button type="button" onClick={finish} aria-label="Close the tour" className="text-fg-3 hover:text-fg"><X size={16} /></button></div>
        <h3 className="m-0 mb-1 font-display text-[26px] font-normal leading-tight">{step.title}</h3>
        <p className="mb-4 mt-0 text-[13px] leading-relaxed text-fg-2">{step.text}</p>
        <div className="flex items-center justify-between"><Button onClick={() => setI(n => Math.max(0, n - 1))} disabled={i === 0}>Back</Button>
          {i < steps.length - 1 ? <Button variant="primary" onClick={() => setI(n => n + 1)}>Next</Button> : <Button variant="primary" onClick={finish}>Done</Button>}</div>
      </motion.div>
    </motion.div>}</AnimatePresence>
  </>
}
