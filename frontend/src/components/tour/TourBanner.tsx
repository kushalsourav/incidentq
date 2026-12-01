'use client'
import { useEffect, useState } from 'react'
import { Banner, Button } from '@/components/ui'
import { Sparkles } from '@/components/ui/icons'
import { emitTour, tourStorage } from './GuidedTour'

/** First-visit offer as an M3 banner. Remembered in localStorage; fails quietly when storage is unavailable. */
export function TourBanner() {
  const [show, setShow] = useState(false)
  useEffect(() => { setShow(tourStorage.get() !== 'done') }, [])
  const dismiss = () => { tourStorage.set('done'); setShow(false) }
  return <div className="mb-6"><Banner open={show} icon={<Sparkles size={24} />} actions={<><Button variant="text" onClick={dismiss}>No thanks</Button><Button variant="text" onClick={() => { setShow(false); emitTour({ action: 'start' }) }}>Start the tour</Button></>}>
    New here? A one-minute tour follows one real investigation from the alert to the judge&apos;s verdict.</Banner></div>
}
