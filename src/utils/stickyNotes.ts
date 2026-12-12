import type { StickyNotePresetId } from '../types';

export type StickyPattern = 'none' | 'ruled' | 'grid' | 'dots';
export type StickyDecoration =
  | 'none'
  | 'stack'
  | 'spiral-top'
  | 'spiral-side'
  | 'holes-left'
  | 'holes-top'
  | 'fold'
  | 'polaroid';

export interface StickyNotePreset {
  id: StickyNotePresetId;
  label: string;
  bg: string;
  ink: string;
  border: string;
  lineColor: string;
  radius: number;
  defaultWidth: number;
  minHeight: number;
  pattern: StickyPattern;
  decoration: StickyDecoration;
  innerBg?: string;
}

export const STICKY_NOTE_PRESETS: StickyNotePreset[] = [
  {
    id: 'kraft-pad',
    label: 'Kraft Pad',
    bg: '#DDD1C4',
    ink: '#261F1A',
    border: '#3A3028',
    lineColor: 'rgba(38, 31, 26, 0.14)',
    radius: 4,
    defaultWidth: 270,
    minHeight: 200,
    pattern: 'none',
    decoration: 'stack',
  },
  {
    id: 'spiral-top',
    label: 'Top Spiral',
    bg: '#F7F1EB',
    ink: '#261F1A',
    border: '#3A3028',
    lineColor: 'rgba(38, 31, 26, 0.12)',
    radius: 6,
    defaultWidth: 275,
    minHeight: 215,
    pattern: 'none',
    decoration: 'spiral-top',
  },
  {
    id: 'spiral-side',
    label: 'Side Spiral',
    bg: '#F8F2EC',
    ink: '#261F1A',
    border: '#3A3028',
    lineColor: 'rgba(38, 31, 26, 0.12)',
    radius: 6,
    defaultWidth: 265,
    minHeight: 220,
    pattern: 'none',
    decoration: 'spiral-side',
  },
  {
    id: 'terracotta-ruled',
    label: 'Coral Lined',
    bg: '#E38372',
    ink: '#261512',
    border: '#3A231E',
    lineColor: 'rgba(38, 21, 18, 0.22)',
    radius: 4,
    defaultWidth: 260,
    minHeight: 230,
    pattern: 'ruled',
    decoration: 'holes-left',
  },
  {
    id: 'kraft-ruled',
    label: 'Kraft Lined',
    bg: '#C2A890',
    ink: '#241B14',
    border: '#3A2E24',
    lineColor: 'rgba(36, 27, 20, 0.20)',
    radius: 3,
    defaultWidth: 260,
    minHeight: 230,
    pattern: 'ruled',
    decoration: 'none',
  },
  {
    id: 'grid-sheet',
    label: 'Graph Sheet',
    bg: '#FAF7F2',
    ink: '#26211D',
    border: '#3A322C',
    lineColor: 'rgba(38, 33, 29, 0.14)',
    radius: 3,
    defaultWidth: 260,
    minHeight: 225,
    pattern: 'grid',
    decoration: 'none',
  },
  {
    id: 'blush-grid',
    label: 'Peach Grid',
    bg: '#F9CFC0',
    ink: '#2E1D18',
    border: '#442D26',
    lineColor: 'rgba(68, 45, 38, 0.18)',
    radius: 3,
    defaultWidth: 265,
    minHeight: 225,
    pattern: 'grid',
    decoration: 'none',
  },
  {
    id: 'espresso-dots',
    label: 'Espresso Dots',
    bg: '#59422D',
    ink: '#FAF3EA',
    border: '#2B1F14',
    lineColor: 'rgba(250, 243, 234, 0.30)',
    radius: 4,
    defaultWidth: 265,
    minHeight: 225,
    pattern: 'dots',
    decoration: 'none',
  },
  {
    id: 'folded-corner',
    label: 'Folded Note',
    bg: '#DFCCC3',
    ink: '#261F1A',
    border: '#3A3028',
    lineColor: 'rgba(38, 31, 26, 0.14)',
    radius: 4,
    defaultWidth: 260,
    minHeight: 220,
    pattern: 'none',
    decoration: 'fold',
  },
  {
    id: 'polaroid-frame',
    label: 'Frame Card',
    bg: '#D6C7BC',
    ink: '#261F1A',
    border: '#3A3028',
    lineColor: 'rgba(38, 31, 26, 0.14)',
    innerBg: '#F9F5F1',
    radius: 4,
    defaultWidth: 255,
    minHeight: 245,
    pattern: 'none',
    decoration: 'polaroid',
  },
  {
    id: 'terracotta-stack',
    label: 'Coral Stack',
    bg: '#E28372',
    ink: '#261512',
    border: '#3A231E',
    lineColor: 'rgba(38, 21, 18, 0.18)',
    radius: 4,
    defaultWidth: 275,
    minHeight: 210,
    pattern: 'none',
    decoration: 'stack',
  },
  {
    id: 'rounded-kraft',
    label: 'Walnut Card',
    bg: '#A68967',
    ink: '#FAF5EE',
    border: '#3A2E21',
    lineColor: 'rgba(250, 245, 238, 0.22)',
    radius: 20,
    defaultWidth: 260,
    minHeight: 225,
    pattern: 'none',
    decoration: 'none',
  },
];

const PRESET_MAP = new Map<StickyNotePresetId, StickyNotePreset>(
  STICKY_NOTE_PRESETS.map((p) => [p.id, p])
);

export function isStickyNotePresetId(value: unknown): value is StickyNotePresetId {
  return typeof value === 'string' && PRESET_MAP.has(value as StickyNotePresetId);
}

export function getStickyNotePreset(id: StickyNotePresetId | undefined): StickyNotePreset | undefined {
  return id ? PRESET_MAP.get(id) : undefined;
}
