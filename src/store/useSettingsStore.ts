import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const defaultShortcuts = {
  search: 'k',
  library: 'j',
  sidebar: 'b',
};

export type ShortcutAction = keyof typeof defaultShortcuts;
export const shortcutKeys = ['b', 'g', 'j', 'k', 'm', 'q', 'u', 'y'];
export const MIN_SIDEBAR_WIDTH = 208;
export const MAX_SIDEBAR_WIDTH = 300;

export function formatShortcut(key: string): string {
  const accelerator = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  return `${accelerator}${key.toUpperCase()}`;
}

interface SettingsState {
  showCanvasGrid: boolean;
  snapToGrid: boolean;
  showPaperGrain: boolean;
  fadeCanvasControls: boolean;
  aiEnabled: boolean;
  sidebarWidth: number;
  shortcuts: Record<ShortcutAction, string>;
  setShowCanvasGrid: (visible: boolean) => void;
  setSnapToGrid: (enabled: boolean) => void;
  setShowPaperGrain: (visible: boolean) => void;
  setFadeCanvasControls: (enabled: boolean) => void;
  setAiEnabled: (enabled: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setShortcut: (action: ShortcutAction, key: string) => void;
  resetShortcuts: () => void;
}

export const useSettingsStore = create<SettingsState>()(persist((set) => ({
  showCanvasGrid: true,
  snapToGrid: false,
  showPaperGrain: true,
  fadeCanvasControls: true,
  aiEnabled: true,
  sidebarWidth: 232,
  shortcuts: defaultShortcuts,
  setShowCanvasGrid: (showCanvasGrid) => set({ showCanvasGrid }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  setShowPaperGrain: (showPaperGrain) => set({ showPaperGrain }),
  setFadeCanvasControls: (fadeCanvasControls) => set({ fadeCanvasControls }),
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
}), { name: 'notebook-settings' }));
