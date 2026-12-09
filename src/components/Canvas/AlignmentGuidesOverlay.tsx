import { type FC, memo } from 'react';
import { useNotesStore } from '../../store/useNotesStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';

/**
 * Renders temporary Figma-style alignment lines, intersection ticks, and
 * equal-spacing distance badges inside WorldLayer while dragging or resizing.
 */
const AlignmentGuidesOverlayInner: FC = () => {
  const guides = useUiStore((state) => state.alignmentGuides);
  const zoom = useNotesStore((state) => {
    const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    return nb?.sections.find((s) => s.id === state.activeSectionId)?.viewport.zoom ?? 1;
  });
  const isDark = useThemeStore((state) => state.theme === 'dark');

  if (guides.length === 0) return null;

  const color = isDark ? '#FF6467' : '#E5484D';
  const stroke = 1 / zoom;
  const overhang = 10 / zoom;
  const tick = 3 / zoom;
  const cap = 4 / zoom;
  const invScale = 1 / zoom;

  return (
    <div
      data-alignment-guides="true"
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      style={{ zIndex: 9997 }}
    >
      <svg
        className="overflow-visible pointer-events-none"
        style={{ position: 'absolute', top: 0, left: 0, overflow: 'visible' }}
      >
        {guides.map((guide, index) => {
          if (guide.kind === 'line') {
            const x1 = guide.axis === 'x' ? guide.pos : guide.start - overhang;
            const y1 = guide.axis === 'x' ? guide.start - overhang : guide.pos;
            const x2 = guide.axis === 'x' ? guide.pos : guide.end + overhang;
            const y2 = guide.axis === 'x' ? guide.end + overhang : guide.pos;

            return (
              <g key={`line-${index}`} stroke={color} strokeWidth={stroke} strokeOpacity={0.9}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} />
                {guide.points.map((pt, pIdx) => {
                  const cx = guide.axis === 'x' ? guide.pos : pt;
                  const cy = guide.axis === 'x' ? pt : guide.pos;
                  return (
                    <g key={pIdx}>
                      <line x1={cx - tick} y1={cy - tick} x2={cx + tick} y2={cy + tick} />
                      <line x1={cx - tick} y1={cy + tick} x2={cx + tick} y2={cy - tick} />
                    </g>
                  );
                })}
              </g>
            );
          }

          const x1 = guide.axis === 'x' ? guide.start : guide.crossPos;
          const y1 = guide.axis === 'x' ? guide.crossPos : guide.start;
          const x2 = guide.axis === 'x' ? guide.end : guide.crossPos;
          const y2 = guide.axis === 'x' ? guide.crossPos : guide.end;

          return (
            <g key={`space-${index}`} stroke={color} strokeWidth={stroke} strokeOpacity={0.9}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} />
              {guide.axis === 'x' ? (
                <>
                  <line x1={x1} y1={y1 - cap} x2={x1} y2={y1 + cap} />
                  <line x1={x2} y1={y2 - cap} x2={x2} y2={y2 + cap} />
                </>
              ) : (
                <>
                  <line x1={x1 - cap} y1={y1} x2={x1 + cap} y2={y1} />
                  <line x1={x2 - cap} y1={y2} x2={x2 + cap} y2={y2} />
                </>
              )}
            </g>
          );
        })}
      </svg>

      {guides.map((guide, index) => {
        if (guide.kind !== 'spacing') return null;
        const midX = guide.axis === 'x' ? (guide.start + guide.end) / 2 : guide.crossPos;
        const midY = guide.axis === 'x' ? guide.crossPos : (guide.start + guide.end) / 2;
        return (
          <div
            key={`badge-${index}`}
            style={{
              position: 'absolute',
              left: `${midX}px`,
              top: `${midY}px`,
              transform: `translate(-50%, -50%) scale(${invScale})`,
              backgroundColor: color,
            }}
            className="rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none text-white shadow-xs whitespace-nowrap"
          >
            {Math.round(guide.gap)}
          </div>
        );
      })}
    </div>
  );
};

export const AlignmentGuidesOverlay = memo(AlignmentGuidesOverlayInner);
