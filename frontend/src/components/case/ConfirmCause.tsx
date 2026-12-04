'use client'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { SegmentedButton, Banner, Button, Card, CardHeader, Select, TextField } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, ApiError, postJson } from '@/lib/api'
import { prettyComponent } from '@/lib/cases'
import { fmtDate } from '@/lib/fmt'
import { LinkButton } from '@/components/ui'
import { useCase } from './CaseContext'
import { useComponentGraph } from './ComponentGraph'
type Confirmed = { kind: 'component' | 'nothing' | 'other'; component: string | null; text: string | null; confirmed_at: string }
const nm = (s: string) => prettyComponent(s.replace(/_AWS::.*$/, ''))
/** After the postmortem: what really caused it. The incident then becomes a test case with a known answer, and every new version of the agent must handle it. */
export function ConfirmCause() {
  const { incident, run, refresh, summary } = useCase()
  const { health } = useApp()
  const readOnly = !!health?.read_only
  const graph = useComponentGraph(incident.id, true)
  const known = incident.source_kind === 'controlled-synthetic' || incident.source_kind === 'public-dataset'
  const [confirmed, setConfirmed] = useState<Confirmed | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<'component' | 'nothing' | 'other'>('component')
  const [component, setComponent] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<string | null>(null)
  useEffect(() => { if (!known) api<{ confirmed: Confirmed | null }>(`/api/incidents/${encodeURIComponent(incident.id)}/confirmed-cause`).then(r => setConfirmed(r.confirmed)).catch(() => setConfirmed(null)) }, [incident.id, known])
  const kindNow = summary.outcome.kind
  if (known) return <Card variant="outlined" className="flex items-center gap-3 text-body-m text-on-surface"><Icon name="verified_user" className="text-primary" />
    <span><b className="font-medium">Known answer from the dataset.</b> {!run ? 'There is no saved answer to compare yet.' : kindNow === 'proven' || kindNow === 'declined' ? 'The agent\u2019s answer matches it.' : kindNow === 'pending' || kindNow === 'unscored' || kindNow === 'undetermined' ? 'The answer could not be compared with it.' : 'The agent\u2019s answer does not match it.'} The referee grades against it, and it is one of the cases every version is tested on.</span></Card>
  const save = async () => {
    setBusy(true); setError('')
    try {
      const r = await postJson<{ confirmed: Confirmed; graded: { accuracy?: string | null }[] }>(`/api/incidents/${encodeURIComponent(incident.id)}/confirmed-cause`, { kind, ...(kind === 'component' ? { component } : {}), ...(kind === 'other' ? { text } : {}) })
      setConfirmed(r.confirmed); setOpen(false)
      const n = r.graded.length
      setResult(n === 0 ? 'Saved. The next investigation of this incident is graded against it.' : `Saved. The referee graded ${n} saved answer${n === 1 ? '' : 's'} again.`)
      refresh(); window.dispatchEvent(new Event('iiq:case-changed'))
    } catch (e) { setError(e instanceof ApiError || e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const word = confirmed ? (confirmed.kind === 'nothing' ? 'Nothing was wrong' : confirmed.kind === 'component' ? `The cause was ${nm(confirmed.component ?? '')}` : `The cause was something else: ${confirmed.text}`) : ''
  const nodes = graph?.nodes ?? []
  return <Card variant="outlined" className="flex flex-col gap-3">
    <CardHeader title={confirmed ? 'Confirmed by you' : 'Confirm the cause'} leading={<Icon name="verified_user" className="text-primary" />}
      supporting={confirmed ? `${fmtDate(confirmed.confirmed_at)}. The investigator never sees it.` : 'After your postmortem, say what really caused it. This incident then becomes a test every upgrade of the agent must pass.'} />
    {confirmed && <p className="m-0 text-body-l text-on-surface">{word}.</p>}
    {result && <p className="m-0 text-body-m text-on-surface" role="status">{result}</p>}
    {!run && !confirmed && <p className="m-0 text-body-s text-on-surface-variant">There is no saved answer to grade yet. It will be graded against this when you investigate.</p>}
    {readOnly ? <Banner icon={<Icon name="lock" />}>This is a read-only demo, so a cause cannot be confirmed.</Banner>
      : !open ? <div><Button variant={confirmed ? 'text' : 'tonal'} icon={<Icon name="check" size={18} />} onClick={() => setOpen(true)}>{confirmed ? 'Change it' : 'Confirm the cause'}</Button></div>
      : <div className="flex flex-col gap-3">
        <SegmentedButton ariaLabel="What was the cause" value={kind} onChange={v => setKind(v as typeof kind)} options={[{ value: 'component', label: 'A component' }, { value: 'nothing', label: 'Nothing was wrong' }, { value: 'other', label: 'Something else' }]} />
        {kind === 'component' && (nodes.length > 0 ? <Select label="Which component?" aria-label="Which component caused it" value={component} onChange={e => setComponent(e.target.value)} className="w-full min-[700px]:w-[420px]"><option value="">Choose a component</option>{nodes.map(n => <option key={n} value={n}>{nm(n)}</option>)}</Select>
          : <TextField label="Which component?" value={component} onChange={e => setComponent(e.target.value)} maxLength={200} />)}
        {kind === 'other' && <TextField label="What was it?" value={text} onChange={e => setText(e.target.value)} maxLength={500} helper="A few words, as your postmortem says it" />}
        {error && <p className="m-0 text-body-m text-error" role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2"><Button variant="filled" disabled={busy || (kind === 'component' && !component) || (kind === 'other' && text.trim().length < 8)} onClick={() => void save()} icon={<Icon name={busy ? 'progress_activity' : 'verified_user'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>Confirm</Button>
          <Button variant="text" onClick={() => { setOpen(false); setError('') }}>Cancel</Button></div>
      </div>}
  </Card>
}

const MISTAKES = new Set(['wrong', 'guessing', 'ranout', 'nocause'])
/** Closes the thread: when the answer was wrong or not proven, say that the agent learns from mistakes like this, and where to watch it. */
export function LearnsFromThis() {
  const { summary, run } = useCase()
  if (!run || !MISTAKES.has(summary.outcome.kind)) return null
  return <Card variant="filled" className="flex flex-wrap items-center gap-4">
    <Icon name="trending_up" className="text-primary" />
    <div className="min-w-[240px] flex-1"><div className="text-title-m text-on-surface">Your agent learns from mistakes like this</div>
      <p className="m-0 text-body-m text-on-surface-variant">When it gets incidents wrong, the improver writes a better version of the agent. That version is tested on cases it was not tuned on, and goes live only if you approve it.</p></div>
    <LinkButton variant="tonal" href="/agent#train" icon={<Icon name="model_training" size={18} />}>See how it learns</LinkButton>
  </Card>
}
