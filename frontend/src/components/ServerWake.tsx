'use client'
import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from '@/components/motion'
import { Icon } from '@/components/ui/icons'
import { dur, ease } from '@/lib/theme'
import { subscribeKeepalive, type WakeState } from '@/lib/keepalive'
export const WAKING_TEXT = 'Waking the server… this can take up to a minute'
export const READY_TEXT = 'Server ready'
/** Pure view of the wake-up state: a Material snackbar that stays while the server wakes and says "Server ready" briefly when it answers. */
export function WakeSnackbar({ state }: { state: WakeState }) {
  return <AnimatePresence>{state !== 'idle' && <motion.div key={state} role="status" aria-live="polite" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
    transition={{ duration: dur.medium2, ease: ease.decelerate }}
    className="fixed bottom-24 left-1/2 z-[70] flex min-w-[240px] max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3 rounded-xs bg-inverse-surface px-4 py-3 text-body-m text-inverse-on-surface elev-3 min-[600px]:bottom-4">
    {state === 'waking' ? <Icon name="progress_activity" size={20} className="animate-spin motion-reduce:animate-none" /> : <Icon name="check_circle" size={20} fill />}
    <span>{state === 'waking' ? WAKING_TEXT : READY_TEXT}</span></motion.div>}</AnimatePresence>
}
/** Starts the app-wide wake-up and keep-alive pings once and shows their state. Mounted once, in the shell. */
export function ServerWake() {
  const [state, setState] = useState<WakeState>('idle')
  useEffect(() => subscribeKeepalive(setState), [])
  return <WakeSnackbar state={state} />
}
