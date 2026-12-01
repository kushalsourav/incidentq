/**
 * Colour and motion tokens for charts, SVG and animation code. Colours are Material 3 role variables (set by src/theme/m3.ts),
 * so they follow the light or dark scheme without any JavaScript. Use `withAlpha` for translucent fills.
 */
const role = (r: string) => `var(--md-sys-color-${r})`
export const palette = {
  bg: role('surface'),
  surface1: role('surface-container-low'),
  surface2: role('surface-container'),
  surface3: role('surface-container-high'),
  surface4: role('surface-container-highest'),
  hairline: role('outline-variant'),
  outline: role('outline'),
  fg: role('on-surface'),
  fg2: role('on-surface-variant'),
  fg3: role('outline'),
  /** Primary: the first series, selected states, evidence that was read. */
  proof: role('primary'),
  onProof: role('on-primary'),
  proofContainer: role('primary-container'),
  secondary: role('secondary'),
  /** Tertiary: the investigator's own marks (cursor, claims). */
  claim: role('tertiary'),
  claimContainer: role('tertiary-container'),
  /** Warning: the judge, anomaly windows that need attention. */
  judge: role('warning'),
  judgeContainer: role('warning-container'),
  danger: role('error'),
  dangerContainer: role('error-container'),
  success: role('success'),
  successContainer: role('success-container'),
  info: role('info'),
  infoContainer: role('info-container'),
  neutral: role('outline'),
} as const
export type PaletteKey = keyof typeof palette

/** A translucent version of any palette colour. `alpha` is 0..1. */
export function withAlpha(color: string, alpha: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(Math.max(0, Math.min(1, alpha)) * 100)}%, transparent)`
}
/** Series colours in order: primary, tertiary, secondary, then the semantic custom colours. */
export const series = [palette.proof, palette.claim, palette.secondary, palette.success, palette.judge, palette.danger, palette.info] as const

export const levelColor: Record<string, string> = {
  critical: palette.danger, error: palette.danger, warn: palette.judge, warning: palette.judge, info: palette.info, debug: palette.neutral,
}

/** Material 3 motion tokens. Easing is cubic-bezier control points; durations are seconds (short 50-200 ms, medium 250-400 ms, long 450-600 ms). */
export const ease = {
  emphasized: [0.2, 0, 0, 1],
  decelerate: [0.05, 0.7, 0.1, 1],
  accelerate: [0.3, 0, 0.8, 0.15],
  standard: [0.2, 0, 0, 1],
} as const
export const dur = {
  short1: 0.05, short2: 0.1, short3: 0.15, short4: 0.2,
  medium1: 0.25, medium2: 0.3, medium3: 0.35, medium4: 0.4,
  long1: 0.45, long2: 0.5, long3: 0.55, long4: 0.6,
} as const
/** Back-compat names used by existing animation code. */
export const easeOut = ease.decelerate
export const timing = { ui: dur.medium1, uiSlow: dur.medium3, story: dur.long2, storySlow: dur.long4 } as const
