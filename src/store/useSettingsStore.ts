import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const defaultShortcuts = {
  search: 'k',
  library: 'j',
  sidebar: 'b',
};

export type ShortcutAction = keyof typeof defaultShortcuts;
export const shortcutKeys = ['b', 'g', 'j', 'k', 'm', 'q', 'u', 'y'];

export function formatShortcut(key: string): string {
  const accelerator = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  return `${accelerator}${key.toUpperCase()}`;
}

interface SettingsState {
  showCanvasGrid: boolean;
  aiEnabled: boolean;
  shortcuts: Record<ShortcutAction, string>;
  setShowCanvasGrid: (visible: boolean) => void;
  setAiEnabled: (enabled: boolean) => void;
  setShortcut: (action: ShortcutAction, key: string) => void;
  resetShortcuts: () => void;
}

export const useSettingsStore = create<SettingsState>()(persist((set) => ({
  showCanvasGrid: true,
  aiEnabled: true,
  shortcuts: defaultShortcuts,
  setShowCanvasGrid: (showCanvasGrid) => set({ showCanvasGrid }),
  setAiEnabled: (aiEnabled) => set({ aiEnabled }),
  setShortcut: (action, key) => set((state) => {
    if (!shortcutKeys.includes(key) ||
        Object.entries(state.shortcuts).some(([other, assigned]) => other !== action && assigned === key)) {
      return state;
    }
    return { shortcuts: { ...state.shortcuts, [action]: key } };
  }),
  resetShortcuts: () => set({ shortcuts: defaultShortcuts }),
}), { name: 'notebook-settings' }));
