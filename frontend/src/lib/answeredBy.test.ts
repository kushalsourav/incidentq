import { describe, expect, it } from 'vitest'
import { answeredByText, differsFromBenchmarks, providerName } from './answeredBy'
describe('answeredByText', () => {
  it('names the model and the provider', () => {
    expect(answeredByText([{ provider: 'google_ai_studio', model: 'gemini-3.5-flash-lite', key_slot: 2, turns: 4 }])).toBe('Answered by gemini-3.5-flash-lite via Google AI Studio')
  })
  it('lists each model once, in order, when a run changed model part-way', () => {
    expect(answeredByText([{ provider: 'openrouter', model: 'vendor/m:free', turns: 2 }, { provider: 'google_ai_studio', model: 'gemini-3.5-flash-lite', turns: 3 }, { provider: 'openrouter', model: 'vendor/m:free', key_slot: 2 }]))
      .toBe('Answered by vendor/m:free via OpenRouter, then gemini-3.5-flash-lite via Google AI Studio')
  })
  it('is null when nothing was recorded (older runs)', () => { expect(answeredByText(undefined)).toBeNull(); expect(answeredByText([])).toBeNull() })
  it('never prints a key slot', () => { expect(answeredByText([{ provider: 'google_ai_studio', model: 'm', key_slot: 7 }])).not.toMatch(/7|slot|key/i) })
})
describe('differsFromBenchmarks', () => {
  it('is true only when a different provider answered', () => {
    expect(differsFromBenchmarks([{ provider: 'google_ai_studio', model: 'g' }], 'openrouter')).toBe(true)
    expect(differsFromBenchmarks([{ provider: 'openrouter', model: 'm' }], 'openrouter')).toBe(false)
    expect(differsFromBenchmarks([{ provider: 'openrouter', model: 'm' }, { provider: 'google_ai_studio', model: 'g' }], 'openrouter')).toBe(true)
    expect(differsFromBenchmarks([], 'openrouter')).toBe(false)
    expect(differsFromBenchmarks([{ provider: 'openrouter', model: 'm' }], undefined)).toBe(false)
  })
})
it('says Gemini differs even when the whole run was pinned to Gemini on purpose', () => {
  expect(differsFromBenchmarks([{ provider: 'google_ai_studio', model: 'g' }], 'google_ai_studio')).toBe(true)
  expect(differsFromBenchmarks([{ provider: 'google_ai_studio', model: 'g' }], undefined)).toBe(true)
})
it('falls back to a readable provider name', () => { expect(providerName('some_new_provider')).toBe('some new provider') })
