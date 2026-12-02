/** Who answered a run: the model and the provider, from the saved record. Never a key, only a key slot number is stored (and not shown). */
export type AnsweredByItem = { provider: string; model: string; key_slot?: number | null; turns?: number }
const PROVIDERS: Record<string, string> = { openrouter: 'OpenRouter', google_ai_studio: 'Google AI Studio', openai_compatible: 'the configured provider' }
export const providerName = (id: string) => PROVIDERS[id] ?? id.replace(/_/g, ' ')
/** "Answered by gemini-3.5-flash-lite via Google AI Studio", or two parts when the answer came from more than one model during the run. Null when nothing was recorded. */
export function answeredByText(items: AnsweredByItem[] | undefined | null): string | null {
  const list = (items ?? []).filter(i => i && i.model)
  if (list.length === 0) return null
  const seen = new Set<string>()
  const parts = list.filter(i => { const k = `${i.provider}|${i.model}`; if (seen.has(k)) return false; seen.add(k); return true }).map(i => `${i.model} via ${providerName(i.provider)}`)
  return `Answered by ${parts.join(', then ')}`
}
/** True when any turn was answered by a provider other than the one the run was pinned to (the one the benchmarks measured). */
export function differsFromBenchmarks(items: AnsweredByItem[] | undefined | null, pinnedProvider: string | undefined | null): boolean {
  if (!pinnedProvider) return false
  return (items ?? []).some(i => i && i.provider && i.provider !== pinnedProvider)
}
export const DIFFERENT_MODEL_NOTE = 'Different model from the benchmarks'
