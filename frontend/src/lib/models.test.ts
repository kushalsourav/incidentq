import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { choiceLine, modelField, showPicker, storedChoice, storeChoice, usableChoice, type ModelChoice, type ModelList } from './models'
const auto: ModelChoice = { id: 'auto', label: 'Automatic', available: true, detail: 'OpenRouter first. Gemini takes over when OpenRouter is rate limited.' }
const or: ModelChoice = { id: 'openrouter', label: 'OpenRouter', available: true, provider: 'openrouter', model: 'vendor/model-a:free', remaining: 880, configured: true }
const gem: ModelChoice = { id: 'gemini', label: 'Gemini', available: true, provider: 'google_ai_studio', model: 'gemini-3.5-flash-lite', remaining: 240, keys: 2, configured: true }
const list = (...choices: ModelChoice[]): ModelList => ({ default: 'auto', choices })
beforeEach(() => sessionStorage.clear())
afterEach(() => vi.unstubAllGlobals())
describe('choiceLine', () => {
  it('names the model, the provider and what is left today', () => {
    expect(choiceLine(or)).toBe('vendor/model-a:free · OpenRouter · 880 left today')
    expect(choiceLine(gem)).toBe('gemini-3.5-flash-lite · Google AI Studio · 240 left today')
  })
  it('describes Automatic as OpenRouter, then Gemini', () => { expect(choiceLine(auto)).toBe('Automatic: OpenRouter, then Gemini') })
  it('gives the reason for a model that cannot be used, in the server\u2019s plain words', () => {
    expect(choiceLine({ ...gem, available: false, reason: 'No Gemini key has been added on this machine.' })).toBe('Gemini: No Gemini key has been added on this machine.')
    expect(choiceLine({ ...auto, available: false, reason: 'No investigator model is set up on this machine.' })).toBe('Automatic: No investigator model is set up on this machine.')
  })
  it('leaves the count out when the server has none', () => { expect(choiceLine({ ...or, remaining: null })).toBe('vendor/model-a:free · OpenRouter') })
})
describe('picker rules', () => {
  it('shows the picker only when Gemini keys have been added', () => {
    expect(showPicker(list(auto, or, { ...gem, configured: false, available: false }))).toBe(false)
    expect(showPicker(list(auto, or))).toBe(false)
    expect(showPicker(list(auto, or, gem))).toBe(true)
    expect(showPicker(list(auto, or, { ...gem, available: false }))).toBe(true)  // listed, with the reason why it cannot be used yet
    expect(showPicker(null)).toBe(false)
  })
  it('falls back to Automatic when the pick cannot be used', () => {
    expect(usableChoice(list(auto, or, gem), 'gemini')).toBe('gemini')
    expect(usableChoice(list(auto, or, { ...gem, available: false }), 'gemini')).toBe('auto')
    expect(usableChoice(null, 'gemini')).toBe('auto')
  })
  it('sends nothing for Automatic, so older behaviour is untouched', () => {
    expect(modelField('auto')).toEqual({})
    expect(modelField('gemini')).toEqual({ model: 'gemini' })
    expect(modelField('openrouter')).toEqual({ model: 'openrouter' })
  })
})
describe('storage', () => {
  it('keeps the pick for the tab and ignores anything unknown', () => {
    expect(storedChoice()).toBe('auto')
    storeChoice('gemini')
    expect(storedChoice()).toBe('gemini')
    sessionStorage.setItem('incidentiq-model-choice', 'claude')
    expect(storedChoice()).toBe('auto')
    expect(localStorage.getItem('incidentiq-model-choice')).toBeNull()
  })
})
