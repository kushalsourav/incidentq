import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBudget, startLive } from '@/lib/live'
import { storedChoice, type ModelList } from '@/lib/models'
import { ModelPicker, NOT_BENCHMARKED } from './ModelPicker'
const base: ModelList = { default: 'auto', choices: [
  { id: 'auto', label: 'Automatic', available: true, detail: 'OpenRouter first. Gemini takes over when OpenRouter is rate limited.' },
  { id: 'openrouter', label: 'OpenRouter', available: true, provider: 'openrouter', model: 'vendor/model-a:free', remaining: 880, configured: true },
  { id: 'gemini', label: 'Gemini', available: true, provider: 'google_ai_studio', model: 'gemini-3.5-flash-lite', remaining: 240, keys: 2, configured: true }] }
const serve = (list: ModelList) => vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/models' ? new Response(JSON.stringify(list)) : new Response('{}', { status: 404 })))
beforeEach(() => sessionStorage.clear())
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
describe('ModelPicker', () => {
  it('shows nothing when no Gemini key has been added', async () => {
    serve({ ...base, choices: [base.choices[0]!, base.choices[1]!, { id: 'gemini', label: 'Gemini', available: false, configured: false, reason: 'No Gemini key has been added on this machine.' }] })
    const { container } = render(<ModelPicker />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
  it('lists Automatic, OpenRouter and Gemini with what is left, and starts on Automatic', async () => {
    serve(base)
    render(<ModelPicker />)
    const button = await screen.findByRole('button', { name: 'Model for the next run' })
    expect(button).toHaveTextContent('Automatic: OpenRouter, then Gemini')
    await userEvent.click(button)
    const options = screen.getAllByRole('option')
    expect(options.map(o => o.textContent?.replace(/check$/, ''))).toEqual(['Automatic: OpenRouter, then Gemini', 'vendor/model-a:free · OpenRouter · 880 left today', 'gemini-3.5-flash-lite · Google AI Studio · 240 left today'])
    expect(screen.queryByText(NOT_BENCHMARKED)).toBeNull()
  })
  it('picking Gemini is remembered for the tab and says the benchmarks did not measure it', async () => {
    serve(base)
    render(<ModelPicker />)
    await userEvent.click(await screen.findByRole('button', { name: 'Model for the next run' }))
    await userEvent.click(screen.getByRole('option', { name: /gemini-3.5-flash-lite/ }))
    expect(await screen.findByText('Gemini is not the model the benchmarks measured.')).toBeInTheDocument()
    expect(storedChoice()).toBe('gemini')
    expect(screen.getByRole('button', { name: 'Model for the next run' })).toHaveTextContent('gemini-3.5-flash-lite')
  })
  it('lists a Gemini that cannot be used yet, greyed out with the reason, and cannot be picked', async () => {
    serve({ ...base, choices: [base.choices[0]!, base.choices[1]!, { id: 'gemini', label: 'Gemini', available: false, configured: true, keys: 1, reason: 'Gemini is set up, but the free-only policy does not allow it yet.' }] })
    render(<ModelPicker />)
    await userEvent.click(await screen.findByRole('button', { name: 'Model for the next run' }))
    const gemini = screen.getByRole('option', { name: /free-only policy/ })
    expect(gemini).toBeDisabled()
    await userEvent.click(gemini)
    expect(storedChoice()).toBe('auto')
  })
  it('goes back to Automatic when the remembered pick is no longer usable', async () => {
    sessionStorage.setItem('incidentiq-model-choice', 'gemini')
    serve({ ...base, choices: [base.choices[0]!, base.choices[1]!, { ...base.choices[2]!, available: false, reason: 'Gemini is set up, but the free-only policy does not allow it yet.' }] })
    render(<ModelPicker />)
    expect(await screen.findByRole('button', { name: 'Model for the next run' })).toHaveTextContent('Automatic')
    expect(screen.queryByText(NOT_BENCHMARKED)).toBeNull()
  })
  it('can be switched off while a run is starting', async () => {
    serve(base)
    render(<ModelPicker disabled />)
    expect(await screen.findByRole('button', { name: 'Model for the next run' })).toBeDisabled()
  })
})
describe('what a run sends', () => {
  const echo = () => { const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response('{}')); vi.stubGlobal('fetch', f); return f }
  it('adds the model to a live run only when it is not Automatic', async () => {
    const f = echo()
    await startLive(1, { fullLoop: false, model: 'gemini' })
    await startLive(1, { fullLoop: false, model: 'auto' })
    await startLive(1, { fullLoop: true })
    const bodies = f.mock.calls.map(c => JSON.parse(String((c[1] as RequestInit).body)))
    expect(bodies[0].model).toBe('gemini')
    expect('model' in bodies[1]).toBe(false)
    expect('model' in bodies[2]).toBe(false)
  })
  it('asks for the budget of the chosen model', async () => {
    const f = echo()
    await getBudget('v2', 'gemini')
    await getBudget(undefined, 'auto')
    await getBudget()
    expect(f.mock.calls.map(c => c[0])).toEqual(['/api/orchestrator/budget?version=v2&model=gemini', '/api/orchestrator/budget', '/api/orchestrator/budget'])
  })
})
