/**
 * Lineage of investigator versions: what changed between two versions and how many cases each solved.
 * Config differences come from the stored version files (tools, limits, prompt fingerprint). The one-line notes are written by hand from the build log.
 */
import type { AgentVersion, Benchmark, VersionEvent } from './api'
import { toolName } from './machine'
import { rightCount } from './benchmarks'

export const VERSION_NOTES: Record<string, string> = {
  v1: 'The first investigator: four read-only lookups and a short step limit.',
  v2: 'Adds explicit rules for saying "not enough evidence" and for citing only rows the tools returned.',
  v3: 'Adds abstention rules and keeps two steps in reserve to write the final answer.',
  v4: 'Adds metric tools: rank the biggest changes, compare two windows, follow recorded dependencies.',
  v5: 'v3\'s abstention rules with v4\'s metric method, and a guard to compare at least two candidates first.',
}
export type Change = { icon: string; text: string }
/** What differs between two version files, in plain words. A version with no listed difference says so. */
export function changesBetween(a: AgentVersion | undefined, b: AgentVersion): Change[] {
  if (!a) return []
  const out: Change[] = []
  const added = (b.tools ?? []).filter(t => !(a.tools ?? []).includes(t)), removed = (a.tools ?? []).filter(t => !(b.tools ?? []).includes(t))
  if (added.length) out.push({ icon: 'add_circle', text: added.length > 2 ? `${added.length} new tools` : added.map(toolName).join(', ') })
  if (removed.length) out.push({ icon: 'remove_circle', text: `${removed.length} tools removed` })
  const steps = [a.limits?.max_steps, b.limits?.max_steps]
  if (steps[0] != null && steps[1] != null && steps[0] !== steps[1]) out.push({ icon: 'steps', text: `Step limit ${steps[0]} to ${steps[1]}` })
  const calls = [a.limits?.max_tool_calls, b.limits?.max_tool_calls]
  if (calls[0] != null && calls[1] != null && calls[0] !== calls[1]) out.push({ icon: 'build', text: `Tool calls ${calls[0]} to ${calls[1]}` })
  if (a.prompt_hash && b.prompt_hash && a.prompt_hash !== b.prompt_hash) out.push({ icon: 'edit_note', text: 'New instructions' })
  return out
}
export type Rate = { solved: number; total: number } | null
export const rateOf = (b: Benchmark | undefined): Rate => (b && b.cases.length ? { solved: rightCount(b), total: b.cases.length } : null)
/** Change in solved cases between two benchmark results over the same section. Null when either is missing or the case counts differ. */
export function deltaOf(a: Rate, b: Rate): number | null { return a && b && a.total === b.total ? b.solved - a.solved : null }
/** The promotion decision for a version, from the version history. */
export function gateDecision(history: VersionEvent[], version: string): 'promoted' | 'blocked' | 'forced' | null {
  const mine = history.filter(h => h.version === version)
  if (mine.some(h => h.kind === 'forced')) return 'forced'
  if (mine.some(h => h.kind === 'activated' || h.kind === 'activated_without_improvement')) return 'promoted'
  if (mine.some(h => h.kind === 'promotion_blocked')) return 'blocked'
  return null
}
