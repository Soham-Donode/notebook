import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { InkBrush, InkStyle } from '../types';
import { INK_BRUSHES, readInkStyle } from '../utils/inkGeometry';

export const DEFAULT_INK_STYLES: Record<InkBrush, InkStyle> = {
  pen: { brush: 'pen', thickness: 3.5, opacity: 1, color: 'auto' },
  fountain: { brush: 'fountain', thickness: 5, opacity: 1, color: 'auto' },
  ballpoint: { brush: 'ballpoint', thickness: 2.5, opacity: 1, color: '#1d4ed8' },
  pencil: { brush: 'pencil', thickness: 3, opacity: 0.72, color: 'auto' },
  highlighter: { brush: 'highlighter', thickness: 18, opacity: 0.32, color: '#facc15' },
};

export interface InkPreset extends InkStyle { id: string }

interface InkSettings {
  brush: InkBrush;
  styles: Record<InkBrush, InkStyle>;
  presets: InkPreset[];
  recognizeShapes: boolean;
  fingerDrawing: boolean;
  eraserSize: number;
  chooseBrush: (brush: InkBrush) => void;
  setStyle: (patch: Partial<Omit<InkStyle, 'brush'>>) => void;
  savePreset: () => void;
  applyPreset: (preset: InkPreset) => void;
  removePreset: (id: string) => void;
  setRecognizeShapes: (enabled: boolean) => void;
  setFingerDrawing: (enabled: boolean) => void;
  setEraserSize: (size: number) => void;
}

const MAX_PRESETS = 12;

export const useInkStore = create<InkSettings>()(persist((set, get) => ({
  brush: 'pen',
  styles: DEFAULT_INK_STYLES,
  presets: [],
  recognizeShapes: false,
  fingerDrawing: true,
  eraserSize: 24,
  chooseBrush: (brush) => set({ brush }),
  setStyle: (patch) => set((state) => {
    const style = readInkStyle({ ...state.styles[state.brush], ...patch });
    return style ? { styles: { ...state.styles, [state.brush]: style } } : state;
  }),
  savePreset: () => {
    const { styles, brush, presets } = get();
    const style = styles[brush];
    if (presets.length >= MAX_PRESETS || presets.some((item) =>
      item.brush === brush && item.color === style.color &&
      item.thickness === style.thickness && item.opacity === style.opacity)) return;
    set({ presets: [...presets, { ...style, id: crypto.randomUUID() }] });
  },
  applyPreset: ({ id: _id, ...style }) => set((state) => ({
    brush: style.brush, styles: { ...state.styles, [style.brush]: style },
  })),
  removePreset: (id) => set((state) => ({ presets: state.presets.filter((preset) => preset.id !== id) })),
  setRecognizeShapes: (recognizeShapes) => set({ recognizeShapes }),
  setFingerDrawing: (fingerDrawing) => set({ fingerDrawing }),
  setEraserSize: (eraserSize) => {
    if (Number.isFinite(eraserSize)) set({ eraserSize: Math.max(4, Math.min(80, eraserSize)) });
  },
}), {
  name: 'notebook-drawing-v1',
  partialize: ({ brush, styles, presets, recognizeShapes, fingerDrawing, eraserSize }) =>
    ({ brush, styles, presets, recognizeShapes, fingerDrawing, eraserSize }),
  merge: (persisted, current) => {
    if (!persisted || typeof persisted !== 'object') return current;
    const saved = persisted as Partial<InkSettings>;
    const styles = { ...current.styles };
    for (const brush of INK_BRUSHES) {
      const style = readInkStyle(saved.styles?.[brush]);
      if (style?.brush === brush) styles[brush] = style;
    }
    const presets = Array.isArray(saved.presets) ? saved.presets.slice(0, MAX_PRESETS).flatMap((item) => {
      const style = readInkStyle(item);
      return style && typeof item.id === 'string' ? [{ ...style, id: item.id }] : [];
    }) : [];
    return {
      ...current, styles, presets,
      brush: saved.brush && INK_BRUSHES.includes(saved.brush) ? saved.brush : current.brush,
      recognizeShapes: saved.recognizeShapes === true,
      fingerDrawing: saved.fingerDrawing !== false,
      eraserSize: typeof saved.eraserSize === 'number' && Number.isFinite(saved.eraserSize)
        ? Math.max(4, Math.min(80, saved.eraserSize)) : current.eraserSize,
    };
  },
}));
