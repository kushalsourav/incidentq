import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askForJudgeCode, getJudgeCode } from '@/lib/judgeCode'
import { JudgeGate, SHARED_QUOTA_NOTE } from './JudgeGate'
beforeEach(() => { sessionStorage.clear() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const checkReturns = (...statuses: number[]) => { const q = [...statuses]; const f = vi.fn(async () => new Response('{}', { status: q.length > 1 ? q.shift()! : q[0]! })); vi.stubGlobal('fetch', f); return f }
describe('JudgeGate', () => {
  it('renders nothing until a write needs the code', () => { render(<JudgeGate />); expect(screen.queryByRole('dialog')).toBeNull() })
  it('asks for the code, explains the shared quota, tests the code, keeps it for the tab and hands it back', async () => {
    const f = checkReturns(200)
    render(<JudgeGate />)
    let answer!: Promise<string | null>
    act(() => { answer = askForJudgeCode('missing') })
    expect(await screen.findByRole('dialog', { name: 'Enter the judge code' })).toBeInTheDocument()
    expect(screen.getByText(SHARED_QUOTA_NOTE)).toBeInTheDocument()
    expect(SHARED_QUOTA_NOTE).toBe('Live runs use free model quotas shared by all judges. Runs you start may disappear when the server restarts.')
    await userEvent.type(screen.getByLabelText('Judge code'), '  the-code ')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await answer).toBe('the-code')
    expect(getJudgeCode()).toBe('the-code')
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toEqual({ 'X-Judge-Code': 'the-code' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
  it('keeps the dialog open and says so when the code is wrong', async () => {
    checkReturns(401, 200)
    render(<JudgeGate />)
    let answer!: Promise<string | null>
    act(() => { answer = askForJudgeCode('missing') })
    await userEvent.type(await screen.findByLabelText('Judge code'), 'nope')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('That code is not right.')).toBeInTheDocument()
    expect(getJudgeCode()).toBe('')
    await userEvent.clear(screen.getByLabelText('Judge code'))
    await userEvent.type(screen.getByLabelText('Judge code'), 'right')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await answer).toBe('right')
  })
  it('says when the server cannot be reached instead of calling the code wrong', async () => {
    checkReturns(502)
    render(<JudgeGate />)
    act(() => { void askForJudgeCode('missing') })
    await userEvent.type(await screen.findByLabelText('Judge code'), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(/could not be reached/)).toBeInTheDocument()
  })
  it('opens already marked wrong when a saved code was refused', async () => {
    render(<JudgeGate />)
    act(() => { void askForJudgeCode('wrong') })
    expect(await screen.findByText('That code is not right.')).toBeInTheDocument()
  })
  it('answers null when the person says not now', async () => {
    render(<JudgeGate />)
    let answer!: Promise<string | null>
    act(() => { answer = askForJudgeCode('missing') })
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(await answer).toBeNull()
    expect(getJudgeCode()).toBe('')
  })
  it('does not send an empty code', async () => {
    const f = checkReturns(200)
    render(<JudgeGate />)
    act(() => { void askForJudgeCode('missing') })
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeDisabled()
    expect(f).not.toHaveBeenCalled()
  })
})
