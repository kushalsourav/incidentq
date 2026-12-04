'use client'
/** One run on Investigate is the whole loop of one sample. The server plans it (how many free requests are left, whether a recording plays instead) and streams it as a run's events. */
import { api, postJson } from './api'
import type { Shift } from './shift'
export type LoopPlan = {
  sample: string; known: boolean; typical: [number, number]; champion: string; remaining: number | null; limit: number | null; mode: 'full' | 'investigate' | 'recording' | 'none'
  reason: 'budget' | 'model' | 'unknown_sample' | null; detail?: string; model_id?: string; recording: { shift_id: string; at: string } | null; judge?: { shifts_used: number; shifts_limit: number } | null
}
export const planLoop = (sample: string, model?: string) => api<LoopPlan>(`/api/loops/plan?sample=${encodeURIComponent(sample)}${model && model !== 'auto' ? `&model=${model}` : ''}`)
export const startLoop = (sample: string, model?: string) => postJson<Shift>('/api/loops', { sample, ...(model && model !== 'auto' ? { model } : {}) })
export const recordingFrom = (at: string) => `Recording from ${new Date(at).toLocaleDateString([], { dateStyle: 'long' })}`
