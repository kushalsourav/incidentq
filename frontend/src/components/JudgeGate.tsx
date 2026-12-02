'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Dialog, TextField } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { checkJudgeCode, registerJudgeCodeAsker, saveJudgeCode, type JudgeReason } from '@/lib/judgeCode'
export const SHARED_QUOTA_NOTE = 'Live runs use free model quotas shared by all judges. Runs you start may disappear when the server restarts.'
/** Asks for the judge code when the server refuses a change that needs it. The code is tested first, then kept for this browser tab only. */
export function JudgeGate() {
  const [reason, setReason] = useState<JudgeReason | null>(null)
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const settle = useRef<((code: string | null) => void) | null>(null)
  useEffect(() => {
    const unregister = registerJudgeCodeAsker(why => new Promise<string | null>(resolve => { settle.current = resolve; setCode(''); setProblem(why === 'wrong' ? 'That code is not right.' : ''); setReason(why) }))
    return () => { unregister(); settle.current?.(null); settle.current = null }  // a question that is still open when the shell goes away is answered "no code"
  }, [])
  const close = useCallback((result: string | null) => { settle.current?.(result); settle.current = null; setReason(null); setBusy(false) }, [])
  const submit = async () => {
    const entered = code.trim()
    if (!entered || busy) return
    setBusy(true); setProblem('')
    const ok = await checkJudgeCode(entered)
    if (ok) { saveJudgeCode(entered); close(entered); return }
    setProblem(ok === false ? 'That code is not right.' : 'The server could not be reached. Try again in a moment.')
    setBusy(false)
  }
  return <Dialog open={reason !== null} onClose={() => close(null)} title="Enter the judge code" icon={<Icon name="key" size={24} />}
    actions={<><Button variant="text" onClick={() => close(null)}>Not now</Button><Button variant="filled" disabled={busy || !code.trim()} onClick={() => void submit()}>Continue</Button></>}>
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit() }}>
      <p className="m-0">Starting a run or changing anything needs the judge code. Reading everything stays open. The code is asked for once and kept only until you close this tab.</p>
      <TextField label="Judge code" type="password" autoComplete="off" autoFocus value={code} onChange={e => setCode(e.target.value)} error={!!problem} helper={problem || undefined} />
      <p className="m-0 text-body-s">{SHARED_QUOTA_NOTE}</p>
    </form>
  </Dialog>
}
