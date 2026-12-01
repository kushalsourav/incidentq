'use client'
import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from '@/components/motion'
import { Card, IconButton, LinkButton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { dur, ease } from '@/lib/theme'
import { Anatomy } from './Anatomy'

const KEY = 'incidentiq-anatomy'
/** The anatomy diagram on the Cases page. Open on the first visit, then it remembers the reader's choice. */
export function AnatomyPanel() {
  const [open, setOpen] = useState(true)
  useEffect(() => { try { if (localStorage.getItem(KEY) === 'closed') setOpen(false) } catch { /* open by default */ } }, [])
  const toggle = () => setOpen(o => { const n = !o; try { localStorage.setItem(KEY, n ? 'open' : 'closed') } catch { /* not remembered */ } return n })
  return <Card as="section" className="mb-6 !p-0" >
    <div className="flex items-center gap-3 px-4 py-3">
      <Icon name="hub" size={24} className="text-tertiary" />
      <div className="min-w-0 flex-1"><h2 className="m-0 text-title-m text-on-surface">How it is put together</h2><p className="m-0 text-body-s text-on-surface-variant">Different kinds of parts, each checking or feeding another.</p></div>
      <LinkButton variant="text" href="/about">Full page</LinkButton>
      <IconButton icon={<Icon name={open ? 'expand_less' : 'expand_more'} />} label={open ? 'Hide the diagram' : 'Show the diagram'} onClick={toggle} aria-expanded={open} />
    </div>
    <AnimatePresence initial={false}>{open && <motion.div key="body" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: dur.medium3, ease: ease.emphasized }} className="overflow-hidden">
      <div className="px-4 pb-4"><Anatomy compact /></div></motion.div>}</AnimatePresence>
  </Card>
}
