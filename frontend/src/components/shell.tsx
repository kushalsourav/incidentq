'use client'
/** Layout primitives shared by every page: window size classes, page container and 12-column grid, page and section headers. */
import { useEffect, useState, type ReactNode } from 'react'
import { cx } from '@/components/ui'

export type WindowClass = 'compact' | 'medium' | 'expanded' | 'large' | 'xlarge'
/** Material window size classes: compact < 600, medium 600 to 839, expanded 840 to 1199, large 1200 to 1599, extra-large >= 1600. */
export function classOf(width: number): WindowClass {
  return width < 600 ? 'compact' : width < 840 ? 'medium' : width < 1200 ? 'expanded' : width < 1600 ? 'large' : 'xlarge'
}
export function useWindowClass(): WindowClass {
  const [c, setC] = useState<WindowClass>('expanded')
  useEffect(() => {
    const read = () => setC(classOf(window.innerWidth))
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])
  return c
}

/** One container for every page: margins 16 (compact) or 24, max width 1440, centred. Content starts at the same left edge everywhere. */
export function PageContainer({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full max-w-[1440px] px-4 pb-16 pt-6 min-[600px]:px-6', className)}>{children}</div>
}
/** 4 columns on compact, 8 on medium, 12 from expanded up; gutters 16 then 24. */
export function Grid12({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('grid grid-cols-4 gap-4 min-[600px]:grid-cols-8 min-[840px]:grid-cols-12 min-[840px]:gap-6', className)}>{children}</div>
}
/** Page header: headline-m title, body-l supporting text (one line), actions on the right, 24 below. */
export function PageHeader({ title, supporting, actions, id }: { title: ReactNode; supporting?: ReactNode; actions?: ReactNode; id?: string }) {
  return <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
    <div className="min-w-0"><h1 id={id} className="m-0 text-headline-m text-on-surface">{title}</h1>{supporting && <p className="m-0 mt-1 max-w-[72ch] text-body-l text-on-surface-variant">{supporting}</p>}</div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>
}
/** Section header: title-l with optional body-m supporting text on the same baseline, 16 below. */
export function SectionHeader({ title, supporting, actions, id }: { title: ReactNode; supporting?: ReactNode; actions?: ReactNode; id?: string }) {
  return <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1"><h2 id={id} className="m-0 text-title-l text-on-surface">{title}</h2>{supporting && <span className="text-body-m text-on-surface-variant">{supporting}</span>}</div>
    {actions && <div className="flex items-center gap-2">{actions}</div>}
  </div>
}
