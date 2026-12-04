'use client'
/** The models a person can pick for a run. The list comes from the server (GET /api/models); nothing here knows a key. */
import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { providerName } from './answeredBy'
export type ModelChoiceId = 'auto' | 'openrouter' | 'gemini'
export type ModelChoice = {
  id: ModelChoiceId; label: string; available: boolean; reason?: string | null; detail?: string | null
  provider?: string | null; model?: string | null; remaining?: number | null; keys?: number; configured?: boolean
}
export type ModelList = { default: ModelChoiceId; choices: ModelChoice[] }
const KEY = 'incidentiq-model-choice'
const EVENT = 'iiq:model-choice'
export const isChoiceId = (v: unknown): v is ModelChoiceId => v === 'auto' || v === 'openrouter' || v === 'gemini'
export const storedChoice = (): ModelChoiceId => { try { const v = sessionStorage.getItem(KEY); return isChoiceId(v) ? v : 'auto' } catch { return 'auto' } }
export const storeChoice = (id: ModelChoiceId) => { try { sessionStorage.setItem(KEY, id) } catch { /* the pick lasts until the page is reloaded */ } window.dispatchEvent(new CustomEvent(EVENT, { detail: id })) }
/** One line for the menu: what it is, who serves it, how many requests this server counts as left today (or why it cannot be used). */
export function choiceLine(c: ModelChoice): string {
  if (c.id === 'auto') return c.available ? `Automatic${c.detail && c.detail.includes('OpenRouter takes over') ? ': Gemini, then OpenRouter' : c.detail ? `: ${c.detail}` : ''}` : `Automatic: ${c.reason ?? 'not available'}`
  const name = c.model ? `${c.model} · ${providerName(c.provider ?? c.id)}` : providerName(c.provider ?? c.id)
  if (!c.available) return `${c.label}: ${c.reason ?? 'not available'}`
  return c.remaining != null ? `${name} · ${c.remaining} left today` : name
}
/** A pick that cannot be used right now falls back to Automatic. */
export function usableChoice(list: ModelList | null, wanted: ModelChoiceId): ModelChoiceId {
  return list?.choices.find(c => c.id === wanted)?.available ? wanted : 'auto'
}
/** The picker appears only when there is a real choice: Gemini keys have been added. */
export const showPicker = (list: ModelList | null): boolean => !!list?.choices.find(c => c.id === 'gemini')?.configured
/** What to put in a request: nothing for Automatic, so older behaviour is untouched. */
export const modelField = (choice: ModelChoiceId): { model?: ModelChoiceId } => (choice === 'auto' ? {} : { model: choice })
export function useModels() {
  const [list, setList] = useState<ModelList | null>(null)
  const [picked, setPicked] = useState<ModelChoiceId>('auto')
  const load = useCallback(() => { api<ModelList>('/api/models').then(setList).catch(() => setList(null)) }, [])
  useEffect(() => {
    setPicked(storedChoice()); load()
    const on = (e: Event) => setPicked((e as CustomEvent<ModelChoiceId>).detail)
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [load])
  const choice = usableChoice(list, picked)
  return { list, choice, setChoice: (id: ModelChoiceId) => { setPicked(id); storeChoice(id) }, refresh: load, field: modelField(choice) }
}
