import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WakeState } from '@/lib/keepalive'
const subscribers: ((s: WakeState) => void)[] = []
const unsubscribe = vi.fn()
vi.mock('@/lib/keepalive', () => ({ subscribeKeepalive: (fn: (s: WakeState) => void) => { subscribers.push(fn); fn('idle'); return unsubscribe } }))
import { READY_TEXT, ServerWake, WAKING_TEXT, WakeSnackbar } from './ServerWake'
afterEach(() => { cleanup(); subscribers.length = 0; unsubscribe.mockClear() })
describe('WakeSnackbar', () => {
  it('shows nothing while idle', () => { render(<WakeSnackbar state="idle" />); expect(screen.queryByRole('status')).toBeNull() })
  it('says the server is waking, with the one-minute note', () => {
    render(<WakeSnackbar state="waking" />)
    expect(screen.getByRole('status')).toHaveTextContent('Waking the server… this can take up to a minute')
    expect(WAKING_TEXT).toBe('Waking the server… this can take up to a minute')
  })
  it('says "Server ready" when the server answers', () => { render(<WakeSnackbar state="ready" />); expect(screen.getByRole('status')).toHaveTextContent(READY_TEXT); expect(READY_TEXT).toBe('Server ready') })
})
describe('ServerWake', () => {
  it('subscribes once, follows the state, and unsubscribes on unmount', async () => {
    const { unmount } = render(<ServerWake />)
    expect(subscribers).toHaveLength(1)
    await act(async () => { subscribers[0]!('waking') })
    expect(await screen.findByText(WAKING_TEXT)).toBeInTheDocument()
    await act(async () => { subscribers[0]!('ready') })
    expect(await screen.findByText('Server ready')).toBeInTheDocument()
    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
})
