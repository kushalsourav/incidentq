/**
 * The machine: every part of the product, what it is made of, and how the parts connect.
 * Pure data. Counts and per-case values are filled in from saved records by components/lab/useMachine.
 */
export type Family = 'ai' | 'rules' | 'kiro' | 'data'
export type NodeId = 'data' | 'detector' | 'investigator' | 'tools' | 'evidence' | 'judge' | 'verdict' | 'kiro' | 'version' | 'benchmark' | 'gate'
export type MachineNode = {
  id: NodeId; title: string; icon: string; family: Family
  /** One plain sentence: what the part does and whether it uses AI. */
  what: string
  /** Position on the 6 x 2 grid of the wide diagram. */
  col: number; row: number
}
/** Left to right on the top row, right to left on the bottom row, then the better version goes back to work. */
export const NODES: MachineNode[] = [
  { id: 'data', title: 'Data sources', icon: 'database', family: 'data', what: 'Public datasets and imported logs and metrics. Nothing is invented.', col: 0, row: 0 },
  { id: 'detector', title: 'Detector', icon: 'radar', family: 'rules', what: 'Fixed rules that mark error bursts and metric jumps. No AI.', col: 1, row: 0 },
  { id: 'investigator', title: 'Investigator', icon: 'psychology', family: 'ai', what: 'A language model that reads the evidence with a few read-only tools and writes an answer with footnotes.', col: 2, row: 0 },
  { id: 'tools', title: 'Tools', icon: 'construction', family: 'rules', what: 'The read-only lookups the investigator may use. It cannot change anything.', col: 3, row: 0 },
  { id: 'evidence', title: 'Evidence', icon: 'receipt_long', family: 'data', what: 'The log lines and metric readings the investigator opened and cited.', col: 4, row: 0 },
  { id: 'judge', title: 'Judge', icon: 'gavel', family: 'rules', what: 'Plain code that tests every claim against the evidence and the known cause. No AI.', col: 5, row: 0 },
  { id: 'verdict', title: 'Verdict', icon: 'verified', family: 'rules', what: 'What happened to the diagnosis: proven, declined, wrong, guessing, or out of steps.', col: 5, row: 1 },
  { id: 'kiro', title: 'Kiro improvement', icon: 'lightbulb', family: 'kiro', what: 'Failures become proposals. A person reviews them and Kiro writes the next investigator version.', col: 4, row: 1 },
  { id: 'version', title: 'New version', icon: 'call_split', family: 'kiro', what: 'Each investigator version is a pair of files with a fingerprint, so a run can always be traced to it.', col: 3, row: 1 },
  { id: 'benchmark', title: 'Benchmark', icon: 'leaderboard', family: 'rules', what: 'Every version runs on the same cases and is judged the same way.', col: 2, row: 1 },
  { id: 'gate', title: 'Promotion gate', icon: 'shield_lock', family: 'rules', what: 'A version only takes over when held-out cases improve. Otherwise it needs a written reason.', col: 1, row: 1 },
]
export const NODE_BY_ID = Object.fromEntries(NODES.map(n => [n.id, n])) as Record<NodeId, MachineNode>
/** Connections in flow order. The last one closes the loop back to the investigator. */
export const EDGES: { from: NodeId; to: NodeId; loop?: boolean }[] = [
  { from: 'data', to: 'detector' }, { from: 'detector', to: 'investigator' }, { from: 'investigator', to: 'tools' }, { from: 'tools', to: 'evidence' },
  { from: 'evidence', to: 'judge' }, { from: 'judge', to: 'verdict' }, { from: 'verdict', to: 'kiro' }, { from: 'kiro', to: 'version' },
  { from: 'version', to: 'benchmark' }, { from: 'benchmark', to: 'gate' }, { from: 'gate', to: 'investigator', loop: true },
]
export const FAMILY_WORDS: Record<Family, { label: string; container: string; dot: string }> = {
  ai: { label: 'AI part', container: 'bg-tertiary-container text-on-tertiary-container', dot: 'bg-tertiary' },
  rules: { label: 'Rule-based part, no AI', container: 'bg-primary-container text-on-primary-container', dot: 'bg-primary' },
  kiro: { label: 'Built with Kiro', container: 'bg-secondary-container text-on-secondary-container', dot: 'bg-secondary' },
  data: { label: 'Data', container: 'bg-surface-container-highest text-on-surface', dot: 'bg-outline' },
}
/** Plain-language names of the investigator's read-only tools. */
export const TOOL_WORDS: Record<string, { name: string; what: string }> = {
  search_evidence: { name: 'Search the evidence', what: 'Finds log lines and metric readings that match a word or a service.' },
  get_evidence: { name: 'Open one row', what: 'Reads one piece of evidence in full, so it can be cited.' },
  list_services: { name: 'List the components', what: 'Shows which components appear in the data.' },
  service_summary: { name: 'Summarise a component', what: 'Counts what one component logged and when.' },
  rank_metric_changes: { name: 'Rank metric changes', what: 'Compares every component against its own usual level and lists the biggest changes.' },
  compare_windows: { name: 'Compare two time windows', what: 'Shows how one metric differs before and during the trouble.' },
  component_neighbors: { name: 'Look at neighbours', what: 'Follows the recorded dependencies around one component.' },
}
export const toolName = (t: string) => TOOL_WORDS[t]?.name ?? t.replace(/_/g, ' ')
