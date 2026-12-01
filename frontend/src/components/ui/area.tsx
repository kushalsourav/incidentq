'use client'
import { useId, type TextareaHTMLAttributes } from 'react'
import { cx } from './core'
/** Outlined multi-line field with a floating label (same look as TextField). */
export function TextArea({ label, helper, className, id, rows = 6, mono, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; helper?: string; mono?: boolean }) {
  const gen = useId(); const fid = id ?? gen
  return <div className={cx('relative', className)}>
    <textarea id={fid} placeholder=" " rows={rows} className={cx('peer w-full resize-y rounded-xs border border-outline bg-transparent px-4 pb-3 pt-4 text-body-l text-on-surface outline-none transition-colors hover:border-on-surface focus:border-2 focus:border-primary disabled:opacity-40', mono && 'font-mono text-body-m')} {...rest} />
    <label htmlFor={fid} className="pointer-events-none absolute left-3 top-4 bg-surface px-1 text-body-l text-on-surface-variant transition-all duration-200 peer-focus:-top-2 peer-focus:text-body-s peer-focus:text-primary peer-[:not(:placeholder-shown)]:-top-2 peer-[:not(:placeholder-shown)]:text-body-s">{label}</label>
    {helper && <div className="mt-1 px-4 text-body-s text-on-surface-variant">{helper}</div>}
  </div>
}
