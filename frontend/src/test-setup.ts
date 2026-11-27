import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

vi.mock('next/navigation', async () => {
  const m = await import('./test-utils/next-navigation')
  return {
    useRouter: () => ({ push: m.pushMock, replace: m.pushMock, refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
    usePathname: () => m.pathnameState.value,
    redirect: vi.fn(),
    notFound: vi.fn(),
  }
})
