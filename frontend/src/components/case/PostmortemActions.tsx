'use client'
import { Check, ClipboardCopy, Download, FileText } from '@/components/ui/icons'
import { Fragment, useCallback, useState } from 'react'
import { motion } from '@/components/motion'
import { Button, Drawer, Footnote } from '@/components/ui'
import type { DetectionRun, DetectionRunSummary, Evidence } from '@/lib/api'
import { cachedGet, caseKind } from '@/lib/cases'
import { verdictOf } from '@/lib/judge'
import { buildPostmortem, postmortemFilename, type PmSection } from '@/lib/postmortem'
import { easeOut } from '@/lib/theme'
import { useCase } from './CaseContext'

/** Render "[3]" markers as footnote pills. */
function WithNotes({ text }: { text: string }) {
  return <>{text.split(/(\[\d+\])/g).map((part, i) => { const m = /^\[(\d+)\]$/.exec(part); return m ? <Footnote key={i} n={Number(m[1])} /> : <Fragment key={i}>{part}</Fragment> })}</>
}
function Section({ s, i }: { s: PmSection; i: number }) {
  return <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 + i * 0.28, duration: 0.5, ease: easeOut }} className="mb-6">
    <h3 className="mb-2 font-sans text-headline-s font-normal text-on-surface">{s.title}</h3>
    <div className="space-y-1 text-body-m text-on-surface-variant">
      {s.blocks.map((b, k) => b.type === 'li' ? <div key={k} className="flex gap-2"><span className="text-primary">•</span><span><WithNotes text={b.text} /></span></div>
        : b.type === 'todo' ? <div key={k} className="flex gap-2"><span className="mt-1 size-3.5 shrink-0 rounded-xs border border-outline-variant" /><span>{b.text}</span></div>
        : b.type === 'quote' ? <blockquote key={k} className="m-0 border-l-2 border-primary/50 pl-3 font-mono text-body-s text-on-surface-variant">{b.text}</blockquote>
        : b.type === 'note' ? <p key={k} className="m-0 text-body-s italic text-on-surface-variant">{b.text}</p>
        : <p key={k} className="m-0 text-on-surface"><WithNotes text={b.text} /></p>)}
    </div>
  </motion.section>
}

export function PostmortemActions() {
  const { incident, summary, run, replay, evaluation, scoring } = useCase()
  const [state, setState] = useState<'idle' | 'working' | 'copied' | 'downloaded' | 'error'>('idle')
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(false)
  const [doc, setDoc] = useState<{ sections: PmSection[]; markdown: string } | null>(null)

  const build = useCallback(async () => {
    if (!run) throw new Error('No saved run')
    const id = encodeURIComponent(incident.id)
    const [dets, rows] = await Promise.all([
      cachedGet<{ items: DetectionRunSummary[] }>(`/api/incidents/${id}/detections`).then(r => r.items).catch(() => [] as DetectionRunSummary[]),
      Promise.all(replay.cited.map(e => cachedGet<Evidence>(`/api/evidence/${encodeURIComponent(e)}`).catch(() => null))),
    ])
    const latest = [...dets].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    const detection = latest ? await cachedGet<DetectionRun>(`/api/detections/${encodeURIComponent(latest.id)}`).then(r => r.result).catch(() => null) : null
    const evidence: Record<string, Evidence> = {}
    rows.forEach(r => { if (r) evidence[r.id] = r })
    const out = buildPostmortem({ incident, kind: caseKind(incident), symptom: summary.symptom, services: summary.services, run, replay, evidence, detection, evaluation: evaluation.data, verdict: verdictOf(run, evaluation.data, scoring) })
    setDoc(out)
    return out
  }, [incident, summary, run, replay, evaluation.data, scoring])

  const act = async (kind: 'copy' | 'download' | 'preview') => {
    setState('working'); setErr('')
    try {
      const out = await build()
      if (kind === 'preview') { setOpen(true); setState('idle'); return }
      if (kind === 'copy') { await navigator.clipboard.writeText(out.markdown); setState('copied') }
      else {
        const url = URL.createObjectURL(new Blob([out.markdown], { type: 'text/markdown;charset=utf-8' }))
        const a = document.createElement('a'); a.href = url; a.download = postmortemFilename(summary.symptom); a.click(); URL.revokeObjectURL(url)
        setState('downloaded')
      }
      window.setTimeout(() => setState('idle'), 1800)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setState('error') }
  }
  if (!run?.answer) return null
  const busy = state === 'working'
  return <div>
    <h3 className="mb-3 text-body-s text-on-surface-variant">Write it up</h3>
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary" disabled={busy} onClick={() => act('copy')} icon={state === 'copied' ? <Check size={15} /> : <ClipboardCopy size={15} />}>{state === 'copied' ? 'Copied' : 'Copy postmortem draft'}</Button>
      <Button disabled={busy} onClick={() => act('download')} icon={state === 'downloaded' ? <Check size={15} /> : <Download size={15} />}>{state === 'downloaded' ? 'Downloaded' : 'Download postmortem'}</Button>
      <Button disabled={busy} onClick={() => act('preview')} icon={<FileText size={15} />}>Preview</Button>
      {state === 'error' && <span className="text-body-m text-error">The draft could not be written: {err}</span>}
    </div>
    <Drawer open={open} onClose={() => setOpen(false)} title="Postmortem draft" width={620}>
      <p className="mb-4 mt-0 text-body-m text-on-surface-variant">Written from the saved run and its evidence. No model was called.</p>
      {doc?.sections.map((s, i) => <Section key={s.id} s={s} i={i} />)}
    </Drawer>
  </div>
}
