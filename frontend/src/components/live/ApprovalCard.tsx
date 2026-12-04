'use client'
import { Button, Card } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { versionWord } from '@/lib/shift'
/** The one human step: the new version passed the gate, and nothing changes until you say yes. */
export function ApprovalCard({ candidate, parent, changes, canDecide, busy, error, onDecide }: { candidate: string; parent?: string | null; changes?: string[]; canDecide: boolean; busy: boolean; error?: string; onDecide: (approve: boolean) => void }) {
  return <div id="approval-card"><Card variant="outlined" large className="flex flex-col gap-3 !border-2 !border-secondary" aria-live="polite">
    <p className="m-0 flex items-center gap-2 text-title-m text-on-surface"><Icon name="how_to_reg" size={22} className="text-secondary" />Approve {versionWord(candidate)}?</p>
    <p className="m-0 text-body-m text-on-surface-variant">It passed the gate: no worse on any test incident{parent ? ` than ${versionWord(parent)}` : ''}, and better on at least one. It becomes the version in use only if you approve.</p>
    {changes && changes.length > 0 && <ul className="m-0 list-disc space-y-0.5 pl-5 text-body-m text-on-surface">{changes.map((c, i) => <li key={i}>{c}</li>)}</ul>}
    {canDecide ? <div className="flex flex-wrap gap-2"><Button variant="filled" icon={<Icon name="rocket_launch" size={18} />} disabled={busy} onClick={() => onDecide(true)}>Approve the new version</Button>
      <Button variant="outlined" disabled={busy} onClick={() => onDecide(false)}>Keep the current one</Button></div>
      : <p className="m-0 text-body-m text-on-surface-variant">You are watching a recording, or a read-only demo, so the choice is switched off.</p>}
    {error && <p role="alert" className="m-0 text-body-m text-error">{error}</p>}
  </Card></div>
}
