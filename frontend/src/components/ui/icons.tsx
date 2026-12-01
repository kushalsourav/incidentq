'use client'
import type { CSSProperties, HTMLAttributes } from 'react'

export type IconProps = Omit<HTMLAttributes<HTMLSpanElement>, 'children'> & { size?: number; color?: string; fill?: boolean; strokeWidth?: number }
/**
 * Material Symbols Rounded, weight 400, fill 0 (fill 1 for selected states). `name` is the symbol's ligature name.
 * The named exports below keep the call sites that used an icon-component API.
 */
export function Icon({ name, size = 24, color, fill = false, className = '', style, strokeWidth: _sw, ...rest }: IconProps & { name: string }) {
  void _sw
  const s: CSSProperties = { fontSize: size, width: size, height: size, color, fontVariationSettings: `'FILL' ${fill ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' ${Math.min(48, Math.max(20, size))}`, ...style }
  return <span aria-hidden={rest['aria-label'] ? undefined : true} className={`material-symbols-rounded shrink-0 ${className}`} style={s} {...rest}>{name}</span>
}
const mk = (name: string) => function SymbolIcon(p: IconProps) { return <Icon name={name} {...p} /> }

export const Activity = mk('monitor_heart')
export const AlertTriangle = mk('warning')
export const ArrowDown = mk('arrow_downward')
export const ArrowLeft = mk('arrow_back')
export const ArrowRight = mk('arrow_forward')
export const ArrowUp = mk('arrow_upward')
export const Bell = mk('notifications')
export const Check = mk('check')
export const ChevronDown = mk('expand_more')
export const ChevronRight = mk('chevron_right')
export const ClipboardCheck = mk('assignment_turned_in')
export const ClipboardCopy = mk('content_copy')
export const Copy = mk('content_copy')
export const Database = mk('database')
export const Download = mk('download')
export const FastForward = mk('fast_forward')
export const FileText = mk('description')
export const Flag = mk('flag')
export const FlaskConical = mk('science')
export const FolderOpen = mk('folder_open')
export const FolderSearch = mk('find_in_page')
export const Footprints = mk('footprint')
export const Gavel = mk('gavel')
export const GitCompareArrows = mk('compare_arrows')
export const Lightbulb = mk('lightbulb')
export const Lock = mk('lock')
export const Minus = mk('remove')
export const Network = mk('hub')
export const Pause = mk('pause')
export const Play = mk('play_arrow')
export const Radar = mk('radar')
export const RefreshCw = mk('refresh')
export const RotateCcw = mk('replay')
export const RotateCw = mk('refresh')
export const Scale = mk('balance')
export const ScanSearch = mk('document_scanner')
export const Search = mk('search')
export const SearchX = mk('search_off')
export const ShieldAlert = mk('gpp_maybe')
export const SkipBack = mk('skip_previous')
export const SkipForward = mk('skip_next')
export const Sparkles = mk('auto_awesome')
export const Square = mk('stop')
export const UploadCloud = mk('cloud_upload')
export const X = mk('close')
