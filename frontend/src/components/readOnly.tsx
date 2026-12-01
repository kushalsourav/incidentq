'use client'
import type { ReactNode } from 'react'
import type { Health } from '@/lib/api'
import { useOptionalApp } from './AppProvider'

/**
 * One shared way to disable write controls when `/health` reports `read_only: true` (public demo).
 * This is a usability layer only: the backend and the Next.js proxy still refuse every write with 403.
 * Outside read-only mode nothing changes. Before `/health` has answered, or outside <AppProvider>, a control is treated as writable.
 */
export const READ_ONLY_TITLE = 'Read-only demo: changes are disabled'

export const isReadOnly = (health: Health | null | undefined): boolean => health?.read_only === true

/** True when the connected backend reports read-only mode. */
export function useReadOnly(): boolean {
  return isReadOnly(useOptionalApp()?.health)
}

/** Props for a button or input that writes: spread onto the element, `<button {...writeGuard(readOnly, busy)}>`. Hides the control in read-only mode. */
export function writeGuard(readOnly: boolean, disabled = false): { disabled: boolean; hidden?: boolean; title?: string; 'aria-description'?: string } {
  // Public demo: write controls are removed from the page, not just greyed out (the global [hidden] rule wins over component display styles).
  return readOnly ? { disabled: true, hidden: true, title: READ_ONLY_TITLE, 'aria-description': READ_ONLY_TITLE } : { disabled }
}

/** Renders its children only when writes are allowed; in read-only mode renders `fallback` (default nothing). Use where hiding loses no information. */
export function WriteOnly({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return <>{useReadOnly() ? fallback : children}</>
}
