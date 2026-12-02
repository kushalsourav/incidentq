/** What changed between two investigator versions, in plain words, from the versions' own configuration (tools, limits, instructions). Nothing is guessed about why. */
import type { AgentVersion } from './api'
const GAINED: Record<string, string> = {
  rank_metric_changes: 'Added a tool that ranks every metric series by how much it changed',
  compare_windows: 'Added a tool that compares one component before and during the incident',
  component_neighbors: 'Added a tool that shows what a component connects to',
  search_evidence: 'Added a tool that searches the logs', get_evidence: 'Added a tool that reads one record', list_services: 'Added a tool that lists the components', service_summary: 'Added a tool that summarises one component',
}
const LOST: Record<string, string> = {
  rank_metric_changes: 'Removed the tool that ranks every metric', compare_windows: 'Removed the tool that compares a component before and during the incident', component_neighbors: 'Removed the tool that shows what a component connects to',
}
const LIMIT_WORDS: Record<string, string> = { max_steps: 'steps', max_tool_calls: 'tool calls' }
const firstSentences = (t: string, n = 1) => (t.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]?/g) ?? []).slice(0, n).join(' ').trim()
export function whatChanged(from: AgentVersion | undefined, to: AgentVersion | undefined): string[] {
  if (!from || !to) return []
  const out: string[] = []
  const spec = to.change_spec?.Change
  if (spec) out.push(firstSentences(spec))  // a version written by the improver agent carries its own plain description of the change
  const a = new Set(from.tools ?? []), b = new Set(to.tools ?? [])
  ;[...b].filter(t => !a.has(t)).forEach(t => out.push(GAINED[t] ?? `Added the ${t.replace(/_/g, ' ')} tool`))
  ;[...a].filter(t => !b.has(t)).forEach(t => out.push(LOST[t] ?? `Removed the ${t.replace(/_/g, ' ')} tool`))
  for (const [k, word] of Object.entries(LIMIT_WORDS)) {
    const x = from.limits?.[k], y = to.limits?.[k]
    if (typeof x === 'number' && typeof y === 'number' && x !== y) out.push(`Allows ${y} ${word} instead of ${x}`)
  }
  if (from.prompt_hash && to.prompt_hash && from.prompt_hash !== to.prompt_hash) out.push('Its written instructions were rewritten')
  if (from.temperature != null && to.temperature != null && from.temperature !== to.temperature) out.push('Its sampling setting is different')
  return out.slice(0, 4)
}
