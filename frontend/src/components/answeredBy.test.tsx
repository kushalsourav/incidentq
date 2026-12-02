import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AnsweredBy } from './AnsweredBy'
afterEach(cleanup)
describe('AnsweredBy', () => {
  it('shows nothing for runs saved before the record existed', () => { const { container } = render(<AnsweredBy items={undefined} pinnedProvider="openrouter" />); expect(container).toBeEmptyDOMElement() })
  it('names the model and provider, with no warning when the pinned provider answered', () => {
    render(<AnsweredBy items={[{ provider: 'openrouter', model: 'vendor/m:free', key_slot: 1, turns: 5 }]} pinnedProvider="openrouter" />)
    expect(screen.getByText('Answered by vendor/m:free via OpenRouter')).toBeInTheDocument()
    expect(screen.queryByText('Different model from the benchmarks')).toBeNull()
  })
  it('says "Different model from the benchmarks" when Gemini answered', () => {
    render(<AnsweredBy items={[{ provider: 'google_ai_studio', model: 'gemini-3.5-flash-lite', key_slot: 2, turns: 3 }]} pinnedProvider="openrouter" />)
    expect(screen.getByText('Answered by gemini-3.5-flash-lite via Google AI Studio')).toBeInTheDocument()
    expect(screen.getByText('Different model from the benchmarks')).toBeInTheDocument()
  })
})
