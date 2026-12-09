import type { FC } from 'react';
import type { A4Orientation, A4PageStyle } from '../../types';
import type { A4PageRect } from '../../utils/a4Pages';

interface A4PagePatternProps {
  rect: A4PageRect;
  isDarkPaper: boolean;
}

const RULE_STEP_PX = 26.46; // 7 mm at 96 dpi
const GRID_MINOR_PX = 18.9; // 5 mm at 96 dpi
const GRID_MAJOR_PX = 94.5; // 25 mm at 96 dpi

export const A4PaperStyleThumbnail: FC<{
  styleId: A4PageStyle;
  orientation?: A4Orientation;
  className?: string;
}> = ({ styleId, orientation = 'portrait', className = '' }) => {
  const isRealistic = styleId === 'realistic';
  const isLandscape = orientation === 'landscape';
  const vw = isLandscape ? 52 : 40;
  const vh = isLandscape ? 40 : 52;

  return (
    <div
      aria-hidden="true"
      className={`relative overflow-hidden rounded-[4px] border border-black/15 dark:border-white/15 shadow-xs ${className}`}
      style={{
        backgroundColor: isRealistic ? '#faf6ed' : '#ffffff',
        boxShadow: isRealistic
          ? 'inset 0 1px 0 rgba(255,255,255,0.85), inset 4px 0 6px -3px rgba(105,78,42,0.18)'
          : undefined,
      }}
    >
      {styleId === 'blank' && null}

      {(styleId === 'ruled' || isRealistic) && (
        <svg viewBox={`0 0 ${vw} ${vh}`} className="h-full w-full">
          {(isLandscape ? [9, 15, 21, 27, 33] : [11, 17, 23, 29, 35, 41, 47]).map((y) => (
            <line
              key={y}
              x1={0}
              y1={y}
              x2={vw}
              y2={y}
              stroke={isRealistic ? 'rgba(116, 94, 66, 0.25)' : 'rgba(100, 116, 139, 0.34)'}
              strokeWidth={0.9}
            />
          ))}
          <line
            x1={9}
            y1={0}
            x2={9}
            y2={vh}
            stroke={isRealistic ? 'rgba(180, 88, 76, 0.32)' : 'rgba(220, 68, 68, 0.36)'}
            strokeWidth={0.9}
          />
        </svg>
      )}

      {styleId === 'dotted' && (
        <svg viewBox={`0 0 ${vw} ${vh}`} className="h-full w-full">
          {(isLandscape ? [8, 16, 24, 32, 40, 46] : [8, 16, 24, 32]).map((cx) =>
            (isLandscape ? [8, 16, 24, 32] : [8, 16, 24, 32, 40, 48]).map((cy) => (
              <circle
                key={`${cx}-${cy}`}
                cx={cx}
                cy={cy}
                r={1.05}
                fill="rgba(15, 23, 42, 0.34)"
              />
            ))
          )}
        </svg>
      )}

      {styleId === 'grid' && (
        <svg viewBox={`0 0 ${vw} ${vh}`} className="h-full w-full">
          {(isLandscape ? [9, 18, 27, 36, 45] : [8, 16, 24, 32]).map((x) => (
            <line
              key={`vx-${x}`}
              x1={x}
              y1={0}
              x2={x}
              y2={vh}
              stroke="rgba(15, 23, 42, 0.16)"
              strokeWidth={0.85}
            />
          ))}
          {(isLandscape ? [8, 16, 24, 32] : [9, 18, 27, 36, 45]).map((y) => (
            <line
              key={`hy-${y}`}
              x1={0}
              y1={y}
              x2={vw}
              y2={y}
              stroke="rgba(15, 23, 42, 0.16)"
              strokeWidth={0.85}
            />
          ))}
        </svg>
      )}
    </div>
  );
};

export const A4PagePattern: FC<A4PagePatternProps> = ({ rect, isDarkPaper }) => {
  const style = rect.pageStyle;
  if (style === 'blank') return null;

  const safeId = rect.page.id.replace(/[^a-zA-Z0-9_-]/g, '') || `p${rect.index}`;

  if (style === 'ruled' || style === 'realistic') {
    const isRealistic = style === 'realistic';
    const topStart = Math.max(58, Math.round(rect.marginPx.top + 18));
    const bottomStop = rect.height - Math.max(24, Math.round(rect.marginPx.bottom));
    const marginRuleX = Math.max(52, Math.round(rect.marginPx.left + 22));

    const yCoords: number[] = [];
    for (let y = topStart; y <= bottomStop; y += RULE_STEP_PX) {
      yCoords.push(Math.round(y * 10) / 10);
    }

    const lineColor = isRealistic
      ? isDarkPaper
        ? 'rgba(255, 255, 255, 0.09)'
        : 'rgba(116, 94, 66, 0.15)'
      : isDarkPaper
      ? 'rgba(148, 163, 184, 0.16)'
      : 'rgba(100, 116, 139, 0.2)';

    const marginRuleColor = isRealistic
      ? isDarkPaper
        ? 'rgba(248, 113, 113, 0.2)'
        : 'rgba(180, 88, 76, 0.22)'
      : isDarkPaper
      ? 'rgba(248, 113, 113, 0.22)'
      : 'rgba(220, 68, 68, 0.24)';

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
        style={
          isRealistic
            ? {
                boxShadow: isDarkPaper
                  ? 'inset 0 1px 0 rgba(255,255,255,0.06), inset 16px 0 28px -18px rgba(0,0,0,0.45), inset 0 -4px 12px rgba(0,0,0,0.28)'
                  : 'inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -3px 10px rgba(120,90,48,0.06), inset 18px 0 28px -18px rgba(98,70,38,0.12), inset -10px 0 18px -14px rgba(98,70,38,0.06)',
              }
            : undefined
        }
      >
        {isRealistic && (
          <svg
            width={rect.width}
            height={rect.height}
            viewBox={`0 0 ${rect.width} ${rect.height}`}
            className="absolute inset-0 h-full w-full"
            style={{
              opacity: isDarkPaper ? 0.06 : 0.085,
              mixBlendMode: isDarkPaper ? 'screen' : 'multiply',
            }}
          >
            <defs>
              <filter id={`paper-grain-${safeId}`} x="0%" y="0%" width="100%" height="100%">
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.72"
                  numOctaves={3}
                  stitchTiles="stitch"
                  result="noise"
                />
                <feColorMatrix type="saturate" values="0" in="noise" result="mono" />
              </filter>
            </defs>
            <rect
              width={rect.width}
              height={rect.height}
              filter={`url(#paper-grain-${safeId})`}
              fill={isDarkPaper ? '#d6cfc2' : '#7b684e'}
            />
          </svg>
        )}
        <svg
          width={rect.width}
          height={rect.height}
          viewBox={`0 0 ${rect.width} ${rect.height}`}
          className="absolute inset-0 h-full w-full"
        >
          {yCoords.map((y) => (
            <line
              key={y}
              x1={0}
              y1={y}
              x2={rect.width}
              y2={y}
              stroke={lineColor}
              strokeWidth={1}
            />
          ))}
          <line
            x1={marginRuleX}
            y1={0}
            x2={marginRuleX}
            y2={rect.height}
            stroke={marginRuleColor}
            strokeWidth={1}
          />
        </svg>
      </div>
    );
  }

  if (style === 'dotted') {
    const dotColor = isDarkPaper ? 'rgba(255, 255, 255, 0.22)' : 'rgba(15, 23, 42, 0.22)';
    const offsetX = (rect.marginPx.left % GRID_MINOR_PX) - GRID_MINOR_PX / 2;
    const offsetY = (rect.marginPx.top % GRID_MINOR_PX) - GRID_MINOR_PX / 2;
    const patId = `a4-dots-${safeId}`;

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      >
        <svg width={rect.width} height={rect.height} className="h-full w-full">
          <defs>
            <pattern
              id={patId}
              width={GRID_MINOR_PX}
              height={GRID_MINOR_PX}
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${offsetX} ${offsetY})`}
            >
              <circle cx={GRID_MINOR_PX / 2} cy={GRID_MINOR_PX / 2} r={0.95} fill={dotColor} />
            </pattern>
          </defs>
          <rect width={rect.width} height={rect.height} fill={`url(#${patId})`} />
        </svg>
      </div>
    );
  }

  // grid
  const minorColor = isDarkPaper ? 'rgba(255, 255, 255, 0.065)' : 'rgba(15, 23, 42, 0.065)';
  const majorColor = isDarkPaper ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.13)';
  const offsetX = rect.marginPx.left % GRID_MAJOR_PX;
  const offsetY = rect.marginPx.top % GRID_MAJOR_PX;
  const minorId = `a4-grid-minor-${safeId}`;
  const majorId = `a4-grid-major-${safeId}`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <svg width={rect.width} height={rect.height} className="h-full w-full">
        <defs>
          <pattern
            id={minorId}
            width={GRID_MINOR_PX}
            height={GRID_MINOR_PX}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${GRID_MINOR_PX} 0 L 0 0 0 ${GRID_MINOR_PX}`}
              fill="none"
              stroke={minorColor}
              strokeWidth={0.85}
            />
          </pattern>
          <pattern
            id={majorId}
            width={GRID_MAJOR_PX}
            height={GRID_MAJOR_PX}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${offsetX} ${offsetY})`}
          >
            <rect width={GRID_MAJOR_PX} height={GRID_MAJOR_PX} fill={`url(#${minorId})`} />
            <path
              d={`M ${GRID_MAJOR_PX} 0 L 0 0 0 ${GRID_MAJOR_PX}`}
              fill="none"
              stroke={majorColor}
              strokeWidth={1}
            />
          </pattern>
        </defs>
        <rect width={rect.width} height={rect.height} fill={`url(#${majorId})`} />
      </svg>
    </div>
  );
};
