import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { isDarkColor } from '../utils/color';

export const defaultShortcuts = {
  search: 'k',
  library: 'j',
  sidebar: 'b',
};

export type ShortcutAction = keyof typeof defaultShortcuts;
export const shortcutKeys = ['b', 'g', 'j', 'k', 'm', 'q', 'u', 'y'];
export const MIN_SIDEBAR_WIDTH = 208;
export const MAX_SIDEBAR_WIDTH = 300;

export const TOOLBAR_TOOLS = [
  ['hand', 'Hand'],
  ['select', 'Select'],
  ['drawing', 'Drawing tools'],
  ['note', 'New note'],
  ['audio', 'Record audio note'],
  ['sticky', 'Sticky notes'],
  ['arrow', 'Arrow'],
  ['shape', 'Shapes'],
  ['import', 'Import file'],
] as const;

export const TOOLBAR_POSITIONS = ['top', 'bottom', 'left', 'right'] as const;
export type ToolbarPosition = typeof TOOLBAR_POSITIONS[number];
export type ToolbarTool = typeof TOOLBAR_TOOLS[number][0];

export const DEFAULT_LIGHT_ACCENT = '#7A4A00';
export const LIGHT_ACCENT_PRESETS = [
  { id: 'leather', label: 'Leather', value: '#7A4A00' },
  { id: 'blue', label: 'Blue', value: '#007AFF' },
  { id: 'indigo', label: 'Indigo', value: '#5856D6' },
  { id: 'purple', label: 'Purple', value: '#AF52DE' },
  { id: 'pink', label: 'Pink', value: '#FF2D55' },
  { id: 'red', label: 'Red', value: '#FF3B30' },
  { id: 'orange', label: 'Orange', value: '#EA580C' },
  { id: 'green', label: 'Green', value: '#16A34A' },
  { id: 'teal', label: 'Teal', value: '#0D9488' },
  { id: 'graphite', label: 'Graphite', value: '#595959' },
] as const;

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

export function normalizeAccentHex(color: string | undefined): string {
  if (!color) return DEFAULT_LIGHT_ACCENT;
  const trimmed = color.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toUpperCase() : DEFAULT_LIGHT_ACCENT;
}

export function applyLightAccentToDocument(color: string | undefined): void {
  if (typeof document === 'undefined') return;
  const accent = normalizeAccentHex(color);
  const isGraphite = accent === '#595959';
  const style = document.documentElement.style;
  style.setProperty('--light-ui-accent', accent);
  style.setProperty('--light-primary-fill', isGraphite ? '#171717' : accent);
  style.setProperty('--light-primary-ink', isDarkColor(accent) ? '#ffffff' : '#111827');
  style.setProperty(
    '--light-ui-selection',
    isGraphite ? '#dededd' : `color-mix(in srgb, ${accent} 13%, transparent)`
  );
}

import { modKeyLabel } from '../utils/platform';

export function formatShortcut(key: string): string {
  return `${modKeyLabel()}${key.toUpperCase()}`;
}

interface SettingsState {
  showCanvasGrid: boolean;
  snapToGrid: boolean;
  showPaperGrain: boolean;
  lightAccentColor: string;
  aiEnabled: boolean;
  sidebarWidth: number;
  shortcuts: Record<ShortcutAction, string>;
  toolbarPosition: ToolbarPosition;
  hiddenToolbarTools: ToolbarTool[];
  setToolbarPosition: (position: ToolbarPosition) => void;
  setToolbarToolVisible: (tool: ToolbarTool, visible: boolean) => void;
  resetToolbarTools: () => void;
  setShowCanvasGrid: (visible: boolean) => void;
  setSnapToGrid: (enabled: boolean) => void;
  setShowPaperGrain: (visible: boolean) => void;
  setLightAccentColor: (color: string) => void;
  setAiEnabled: (enabled: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setShortcut: (action: ShortcutAction, key: string) => void;
  resetShortcuts: () => void;
}

export const useSettingsStore = create<SettingsState>()(persist((set) => ({
  showCanvasGrid: true,
  snapToGrid: false,
  showPaperGrain: true,
  lightAccentColor: DEFAULT_LIGHT_ACCENT,
  aiEnabled: true,
  sidebarWidth: 232,
  shortcuts: defaultShortcuts,
  toolbarPosition: 'right',
  hiddenToolbarTools: [],
  setToolbarPosition: (toolbarPosition) => set({ toolbarPosition }),
  setToolbarToolVisible: (tool, visible) => set((state) => ({
    hiddenToolbarTools: visible
      ? state.hiddenToolbarTools.filter(id => id !== tool)
      : [...new Set([...state.hiddenToolbarTools, tool])],
  })),
  resetToolbarTools: () => set({ hiddenToolbarTools: [] }),
  setShowCanvasGrid: (showCanvasGrid) => set({ showCanvasGrid }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  setShowPaperGrain: (showPaperGrain) => set({ showPaperGrain }),
  setLightAccentColor: (color) => {
    const normalized = normalizeAccentHex(color);
    applyLightAccentToDocument(normalized);
    set({ lightAccentColor: normalized });
  },
  setAiEnabled: (aiEnabled) => set({ aiEnabled }),
  setSidebarWidth: (width) => set({ sidebarWidth: Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(width))) }),
  setShortcut: (action, key) => set((state) => {
    if (!shortcutKeys.includes(key) ||
        Object.entries(state.shortcuts).some(([other, assigned]) => other !== action && assigned === key)) {
      return state;
    }
    return { shortcuts: { ...state.shortcuts, [action]: key } };
  }),
  resetShortcuts: () => set({ shortcuts: defaultShortcuts }),
}), {
  name: 'notebook-settings',
  merge: (persisted, current) => {
    const settings = persisted as Partial<SettingsState> | undefined;
    return {
      ...current,
      ...settings,
      toolbarPosition: TOOLBAR_POSITIONS.find(position => position === settings?.toolbarPosition) ?? 'right',
      hiddenToolbarTools: TOOLBAR_TOOLS
        .map(([tool]) => tool)
        .filter(tool => Array.isArray(settings?.hiddenToolbarTools) && settings.hiddenToolbarTools.includes(tool)),
    };
  },
  onRehydrateStorage: () => (state) => {
    applyLightAccentToDocument(state?.lightAccentColor);
  },
}));

applyLightAccentToDocument(useSettingsStore.getState().lightAccentColor);
