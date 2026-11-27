import { vi } from 'vitest'

/** Shared spies for the mocked `next/navigation` module (see test-setup.ts). */
export const pushMock = vi.fn()
export const pathnameState = { value: '/incidents' }
