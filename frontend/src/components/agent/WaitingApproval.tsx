'use client'
import { useMemo, useState } from 'react'
import { ApprovalCard } from '@/components/live/ApprovalCard'
import { decideShift, deriveShift, useShiftStream, type Shift } from '@/lib/shift'
/** An approval that is waiting (from a run on Investigate): the same card, right under the version in use. */
export function WaitingApproval({ shift, readOnly, onDecided }: { shift: Shift; readOnly: boolean; onDecided: () => void }) {
  const { events } = useShiftStream(shift.id, null)
  const story = useMemo(() => deriveShift(events), [events])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!story.promote) return null
  const decide = async (approve: boolean) => {
    setBusy(true); setError('')
    try { await decideShift(shift.id, approve, ''); onDecided() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return <ApprovalCard candidate={story.promote.candidate} parent={story.promote.parent} changes={story.changes} canDecide={!readOnly} busy={busy} error={error} onDecide={decide} />
}
