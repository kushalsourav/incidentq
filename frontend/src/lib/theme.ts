/** Design palette for charts and SVG. Mirrors the CSS tokens in globals.css (single source for non-CSS colour use). */
export const palette = {
  bg: '#09090b',
  surface1: '#111114',
  surface2: '#17171b',
  surface3: '#1f1f24',
  hairline: '#2a2a30',
  fg: '#f4f4f5',
  fg2: '#a1a1aa',
  fg3: '#71717a',
  /** "Proof": evidence, footnotes, supported claims. */
  proof: '#2dd4bf',
  /** "AI claim": what the investigator says. */
  claim: '#a78bfa',
  /** "Judge": the independent evaluator. */
  judge: '#f5b74a',
  danger: '#f87171',
  success: '#4ade80',
  info: '#60a5fa',
  neutral: '#8a8a94',
} as const
export type PaletteKey = keyof typeof palette

/** Colour with alpha, for SVG fills and glows. `alpha` is 0..1. */
export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** Colours used by evidence severity / level in charts and lanes. */
export const levelColor: Record<string, string> = {
  critical: palette.danger,
  error: palette.danger,
  warn: palette.judge,
  warning: palette.judge,
  info: palette.info,
  debug: palette.neutral,
}

/** Motion timings (seconds). UI = quick, story = cinematic. */
export const timing = { ui: 0.25, uiSlow: 0.35, story: 0.75, storySlow: 0.9 } as const
export const easeOut = [0.16, 1, 0.3, 1] as const
