/**
 * Material Design 3 colour schemes from one seed colour, as CSS custom properties.
 * Light and dark schemes come from @material/material-color-utilities (SchemeTonalSpot). The status colours
 * (success, warning, info) are custom colours harmonised to the seed, each with color / on-color / container / on-container roles.
 * Server-only: the generated CSS is injected once by the root layout; components read roles through Tailwind or var(--md-sys-color-*).
 */
import { argbFromHex, Blend, hexFromArgb, Hct, MaterialDynamicColors, SchemeTonalSpot, TonalPalette } from '@material/material-color-utilities'

export const SEED = '#006A6A'
const CUSTOM = [
  { name: 'success', value: '#2E7D32' },
  { name: 'warning', value: '#B26A00' },
  { name: 'info', value: '#0B57D0' },
] as const

const ROLES = [
  'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer', 'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
  'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer', 'error', 'onError', 'errorContainer', 'onErrorContainer',
  'background', 'onBackground', 'surface', 'surfaceDim', 'surfaceBright', 'surfaceContainerLowest', 'surfaceContainerLow', 'surfaceContainer',
  'surfaceContainerHigh', 'surfaceContainerHighest', 'onSurface', 'surfaceVariant', 'onSurfaceVariant', 'outline', 'outlineVariant',
  'inverseSurface', 'inverseOnSurface', 'inversePrimary', 'surfaceTint', 'scrim', 'shadow',
] as const
type Role = typeof ROLES[number]

const kebab = (s: string) => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
const dc = MaterialDynamicColors as unknown as Record<string, { getArgb: (s: SchemeTonalSpot) => number }>

function scheme(dark: boolean): Record<string, string> {
  const seed = argbFromHex(SEED)
  const s = new SchemeTonalSpot(Hct.fromInt(seed), dark, 0)
  const out: Record<string, string> = {}
  for (const r of ROLES as readonly Role[]) {
    const role = dc[r]
    if (role) out[`--md-sys-color-${kebab(r)}`] = hexFromArgb(role.getArgb(s))
  }
  // Roles the dynamic-colour table does not expose under these names.
  out['--md-sys-color-background'] ??= out['--md-sys-color-surface']
  out['--md-sys-color-on-background'] ??= out['--md-sys-color-on-surface']
  out['--md-sys-color-scrim'] = '#000000'
  out['--md-sys-color-shadow'] = '#000000'
  // Custom colours: harmonise toward the seed, then take the standard tones (light 40/100/90/10, dark 80/20/30/90).
  for (const c of CUSTOM) {
    const pal = TonalPalette.fromInt(Blend.harmonize(argbFromHex(c.value), seed))
    const t = dark ? [80, 20, 30, 90] : [40, 100, 90, 10]
    out[`--md-sys-color-${c.name}`] = hexFromArgb(pal.tone(t[0]))
    out[`--md-sys-color-on-${c.name}`] = hexFromArgb(pal.tone(t[1]))
    out[`--md-sys-color-${c.name}-container`] = hexFromArgb(pal.tone(t[2]))
    out[`--md-sys-color-on-${c.name}-container`] = hexFromArgb(pal.tone(t[3]))
  }
  return out
}
const block = (vars: Record<string, string>) => Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')

/** CSS for both schemes. Default is light; `data-theme="dark"` forces dark; no attribute follows the system preference. */
export function m3Css(): string {
  const light = block(scheme(false)), dark = block(scheme(true))
  return `:root{${light};color-scheme:light}` +
    `@media (prefers-color-scheme: dark){:root:not([data-theme]){${dark};color-scheme:dark}}` +
    `:root[data-theme="light"]{${light};color-scheme:light}` +
    `:root[data-theme="dark"]{${dark};color-scheme:dark}`
}

/** Runs before first paint: applies the saved choice (light, dark or system). Default is light. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem('incidentiq-theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t);else if(t==='system')document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme','light')}catch(e){document.documentElement.setAttribute('data-theme','light')}`
