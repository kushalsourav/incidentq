'use client'
import { Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from '@/components/motion'
import { Button } from '@/components/ui'
import { easeOut } from '@/lib/theme'
import { emitTour, tourStorage } from './GuidedTour'

/** Slim first-visit offer under the Cases headline. Remembered in localStorage; fails quietly when storage is unavailable. */
export function TourBanner() {
  const [show, setShow] = useState(false)
  useEffect(() => { setShow(tourStorage.get() !== 'done') }, [])
  const dismiss = () => { tourStorage.set('done'); setShow(false) }
  return <AnimatePresence>{show && <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.4, ease: easeOut }} className="overflow-hidden" role="region" aria-label="Guided tour">
    <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-proof/30 bg-proof-soft px-4 py-2.5">
      <Sparkles size={16} className="shrink-0 text-proof" />
      <span className="min-w-0 flex-1 text-[14px] text-fg max-[680px]:basis-[calc(100%-2rem)]">New here? A one-minute tour follows one real investigation from the alert to the judge&apos;s verdict.</span>
      <div className="flex gap-2"><Button variant="primary" onClick={() => { setShow(false); emitTour({ action: 'start' }) }}>Start the tour</Button><Button onClick={dismiss}>No thanks</Button></div>
    </div>
  </motion.div>}</AnimatePresence>
}
