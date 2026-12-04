'use client'
import { motion, useReducedMotion } from '@/components/motion'
import { cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import type { PartState } from '@/lib/live'
import { dur, ease } from '@/lib/theme'
export type StepView = { state: PartState; line: string }
const STEPS = [
  { id: 'investigate', title: 'Investigate', icon: 'psychology', who: 'An agent reads the evidence' },
  { id: 'check', title: 'Check', icon: 'gavel', who: 'A referee with no AI tests every claim' },
  { id: 'improve', title: 'Improve', icon: 'trending_up', who: 'It writes a better version, and you decide' },
] as const
/** The whole story in three words, lighting up as the show moves along. */
export function ThreeSteps({ steps }: { steps: Record<'investigate' | 'check' | 'improve', StepView> }) {
  const reduce = useReducedMotion()
  return <ol className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[700px]:grid-cols-3" aria-label="The three steps">
    {STEPS.map((s, i) => {
      const v = steps[s.id]
      const lit = v.state !== 'idle'
      return <motion.li key={s.id} layout={!reduce} className={cx('relative flex items-start gap-3 rounded-md border p-4 transition-colors duration-300',
        v.state === 'failed' ? 'border-transparent bg-error-container text-on-error-container' : v.state === 'waiting' ? 'border-secondary bg-secondary-container text-on-secondary-container' : lit ? 'border-transparent bg-primary-container text-on-primary-container' : 'border-outline-variant bg-surface text-on-surface-variant')}
        initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate, delay: i * 0.06 }} aria-current={v.state === 'running' || v.state === 'waiting' ? 'step' : undefined}>
        <span className={cx('grid size-10 shrink-0 place-items-center rounded-full', lit ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface-variant')}>
          <Icon name={v.state === 'done' ? 'check' : v.state === 'running' ? 'progress_activity' : v.state === 'waiting' ? 'how_to_reg' : s.icon} size={22} className={cx(v.state === 'running' && 'animate-spin motion-reduce:animate-none')} /></span>
        <span className="min-w-0"><span className="block text-title-m">{i + 1}. {s.title}</span><span className="block text-label-m opacity-80">{v.line || s.who}</span></span>
      </motion.li>
    })}
  </ol>
}
