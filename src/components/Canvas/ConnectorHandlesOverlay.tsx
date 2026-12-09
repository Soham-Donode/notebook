import { type FC } from 'react';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';

/**
 * Renders subtle Figma/Miro-style connection ports on an eligible canvas object
 * when hovering with the Arrow tool or dragging an arrow endpoint handle.
 */
export const ConnectorHandlesOverlay: FC = () => {
  const preview = useUiStore((state) => state.connectorTargetPreview);
  const zoom = useNotesStore((state) => {
    const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    const sec = nb?.sections.find((s) => s.id === state.activeSectionId);
    return sec?.viewport.zoom ?? 1;
  });

  if (!preview) return null;

  const invScale = 1 / Math.max(0.25, zoom);
  const { elementBox, ports, activePort } = preview;
  const strokeWidth = Math.max(1, 1.5 * invScale);
  const portSize = 9 * invScale;
  const activePortSize = 11 * invScale;

  return (
    <div className="pointer-events-none fixed top-0 left-0 z-[9995]" aria-hidden="true">
      {/* Subtle target bounding highlight */}
      <div
        className="absolute rounded-[4px]"
        style={{
          left: elementBox.x - 2 * invScale,
          top: elementBox.y - 2 * invScale,
          width: elementBox.width + 4 * invScale,
          height: elementBox.height + 4 * invScale,
          border: `${strokeWidth}px solid color-mix(in srgb, var(--ui-accent) 45%, transparent)`,
        }}
      />

      {/* Four cardinal perimeter anchor ports */}
      {ports.map((port) => {
        const isActive = activePort?.side === port.side;
        const size = isActive ? activePortSize : portSize;
        return (
          <div
            key={port.side}
            className="absolute rounded-full transition-transform duration-75"
            style={{
              left: port.x - size / 2,
              top: port.y - size / 2,
              width: size,
              height: size,
              backgroundColor: isActive ? 'var(--ui-accent)' : 'var(--bg-canvas, #ffffff)',
              border: `${Math.max(1.25, 1.8 * invScale)}px solid ${
                isActive ? '#ffffff' : 'color-mix(in srgb, var(--ui-accent) 82%, transparent)'
              }`,
              boxShadow: isActive
                ? `0 0 0 ${4 * invScale}px color-mix(in srgb, var(--ui-accent) 26%, transparent)`
                : `0 ${1 * invScale}px ${3 * invScale}px rgba(0,0,0,0.18)`,
            }}
          />
        );
      })}
    </div>
  );
};
