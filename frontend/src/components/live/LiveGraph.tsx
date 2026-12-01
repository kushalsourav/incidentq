'use client'
import { AnimatePresence, motion, useReducedMotion } from '@/components/motion'
import { cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { PARTS, type Part, type PartId, type PartState, type PartView } from '@/lib/live'
import { dur, ease } from '@/lib/theme'

const KIND: Record<Part['kind'], { label: string; tone: string; dot: string }> = {
  agent: { label: 'Agent', tone: 'bg-tertiary-container text-on-tertiary-container', dot: 'bg-tertiary' },
  rules: { label: 'Rules, no AI', tone: 'bg-primary-container text-on-primary-container', dot: 'bg-primary' },
  human: { label: 'Person', tone: 'bg-secondary-container text-on-secondary-container', dot: 'bg-secondary' },
  data: { label: 'Data', tone: 'bg-surface-container-highest text-on-surface', dot: 'bg-outline' },
}
const STATE_ICON: Record<PartState, string | null> = { idle: null, running: 'progress_activity', done: 'check_circle', failed: 'error', waiting: 'hourglass_top' }

function PartCard({ part, view, onOpen }: { part: Part; view: PartView; onOpen?: (id: PartId) => void }) {
  const reduce = useReducedMotion()
  const k = KIND[part.kind]
  const lit = view.state !== 'idle'
  const tone = view.state === 'failed' ? 'bg-error-container text-on-error-container' : lit ? k.tone : 'bg-surface text-on-surface'
  const feed = part.kind === 'agent' ? view.feed.slice(-4) : []
  return <motion.button type="button" layout={!reduce} onClick={() => onOpen?.(part.id)} aria-label={`${part.title}: ${view.state}${view.line ? `, ${view.line}` : ''}`}
    className={cx('state-layer relative flex h-full min-h-[132px] w-full min-w-0 flex-col gap-1 rounded-md border p-3 text-left transition-colors duration-300', lit ? 'border-transparent' : 'border-outline-variant', tone,
      view.state === 'running' && 'ring-2 ring-primary', view.state === 'waiting' && 'ring-2 ring-secondary')}>
    <span className="flex items-center gap-2"><Icon name={part.icon} size={20} fill={lit} /><span className="min-w-0 flex-1 text-title-s">{part.title}</span>
      {STATE_ICON[view.state] && <span className={cx('grid place-items-center', view.state === 'running' && 'animate-spin motion-reduce:animate-none')}><Icon name={STATE_ICON[view.state] as string} size={20} /></span>}</span>
    <span className="flex items-center gap-1 text-label-s opacity-80"><i className={cx('inline-block size-2 rounded-full', k.dot)} />{k.label}</span>
    <span className="relative min-h-8 break-words text-label-m">
      <AnimatePresence mode="wait" initial={false}><motion.span key={view.line || part.what} className={cx('block', !view.line && 'opacity-70')} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: dur.short4, ease: ease.standard }}>{view.line || part.what}</motion.span></AnimatePresence></span>
    {feed.length > 0 && <ul className="m-0 mt-1 list-none space-y-0.5 border-t border-current/20 p-0 pt-1 text-label-s" aria-label={`${part.title} activity`}>
      <AnimatePresence initial={false}>{feed.map((f, i) => <motion.li key={`${view.feed.length - feed.length + i}-${f.text}`} initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: dur.short4 }}
        className="flex min-w-0 gap-1 truncate"><span aria-hidden>{f.kind === 'tool' ? '›' : f.kind === 'note' ? '•' : '“'}</span><span className="truncate" title={f.text}>{f.text}</span></motion.li>)}</AnimatePresence></ul>}
  </motion.button>
}

/** The orchestrator graph as drawn: ten parts in two rows, lit by the events that have arrived. */
export function LiveGraph({ views, onOpen }: { views: Record<PartId, PartView>; onOpen?: (id: PartId) => void }) {
  const row1 = PARTS.slice(0, 5), row2 = PARTS.slice(5).reverse()
  const arrow = (dir: 'right' | 'left', hot: boolean) => <span className={cx('hidden items-center justify-center min-[900px]:flex', hot ? 'text-primary' : 'text-outline')} aria-hidden><Icon name={dir === 'right' ? 'arrow_forward' : 'arrow_back'} size={20} /></span>
  const hot = (id: PartId) => views[id].state === 'done'
  return <div className="space-y-3">
    <div className="grid gap-3 min-[900px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
      {row1.map((p, i) => <div key={p.id} className="contents">{i > 0 && arrow('right', hot(row1[i - 1].id))}<PartCard part={p} view={views[p.id]} onOpen={onOpen} /></div>)}</div>
    <div className="flex items-center justify-end gap-2 pr-1 text-label-m text-on-surface-variant max-[899px]:hidden"><Icon name="arrow_downward" size={18} />The repair is planned for every run. A run that did not pass goes on to the improver.</div>
    <div className="grid gap-3 min-[900px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
      {row2.map((p, i) => <div key={p.id} className="contents">{i > 0 && arrow('left', hot(row2[i].id))}<PartCard part={p} view={views[p.id]} onOpen={onOpen} /></div>)}</div>
  </div>
}
