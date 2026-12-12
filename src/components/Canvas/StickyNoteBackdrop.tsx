import type { CSSProperties, FC } from 'react';
import type { StickyNotePreset } from '../../utils/stickyNotes';

interface StickyNoteBackdropProps {
  preset: StickyNotePreset;
  compact?: boolean;
}

function getPatternStyle(preset: StickyNotePreset, compact: boolean): CSSProperties {
  const step = compact ? 10 : 24;
  if (preset.pattern === 'ruled') {
    return {
      backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${step - 1}px, ${preset.lineColor} ${step - 1}px, ${preset.lineColor} ${step}px)`,
      backgroundPosition: `0 ${compact ? 6 : 16}px`,
    };
  }
  if (preset.pattern === 'grid') {
    const g = compact ? 9 : 22;
    return {
      backgroundImage: `linear-gradient(to right, ${preset.lineColor} 1px, transparent 1px), linear-gradient(to bottom, ${preset.lineColor} 1px, transparent 1px)`,
      backgroundSize: `${g}px ${g}px`,
    };
  }
  if (preset.pattern === 'dots') {
    const d = compact ? 9 : 20;
    return {
      backgroundImage: `radial-gradient(circle, ${preset.lineColor} ${compact ? 0.9 : 1.3}px, transparent ${compact ? 1 : 1.4}px)`,
      backgroundSize: `${d}px ${d}px`,
      backgroundPosition: `${d / 2}px ${d / 2}px`,
    };
  }
  return {};
}

export const StickyNoteBackdrop: FC<StickyNoteBackdropProps> = ({ preset, compact = false }) => {
  const borderWidth = compact ? 1.25 : 1.5;
  const radius = compact ? Math.min(preset.radius, 10) : preset.radius;
  const patternStyle = getPatternStyle(preset, compact);

  const isFold = preset.decoration === 'fold';
  const foldSize = compact ? 12 : 24;
  const isStack = preset.decoration === 'stack';

  return (
    <div
      className="pointer-events-none absolute inset-0 select-none"
      aria-hidden="true"
    >
      {/* Layered stack shadow cards */}
      {isStack && (
        <>
          <div
            className="absolute inset-0"
            style={{
              transform: compact ? 'translate(-2px, 3px)' : 'translate(-4px, 5px)',
              borderRadius: radius,
              backgroundColor: preset.bg,
              border: `${borderWidth}px solid ${preset.border}`,
              opacity: 0.72,
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              transform: compact ? 'translate(-1px, 1.5px)' : 'translate(-2px, 2.5px)',
              borderRadius: radius,
              backgroundColor: preset.bg,
              border: `${borderWidth}px solid ${preset.border}`,
              opacity: 0.88,
            }}
          />
        </>
      )}

      {/* Main paper sheet */}
      <div
        className="absolute inset-0 overflow-hidden"
        style={{
          backgroundColor: preset.bg,
          border: `${borderWidth}px solid ${preset.border}`,
          borderRadius: radius,
          borderBottomRightRadius: isFold ? 0 : radius,
          clipPath: isFold
            ? `polygon(0 0, 100% 0, 100% calc(100% - ${foldSize}px), calc(100% - ${foldSize}px) 100%, 0 100%)`
            : undefined,
          boxShadow: isStack
            ? undefined
            : compact
            ? '0 2px 5px rgba(0,0,0,0.08)'
            : '0 4px 14px rgba(0,0,0,0.09)',
          ...patternStyle,
        }}
      >
        {/* Polaroid inner card */}
        {preset.decoration === 'polaroid' && (
          <div
            style={{
              position: 'absolute',
              inset: compact ? '6px 6px 14px 6px' : '14px 14px 36px 14px',
              backgroundColor: preset.innerBg ?? '#F9F5F1',
              border: `1px solid ${preset.border}`,
              borderRadius: 2,
            }}
          />
        )}

        {/* Left binder holes */}
        {preset.decoration === 'holes-left' && (
          <div
            className="absolute top-0 bottom-0 flex flex-col justify-between"
            style={{
              left: compact ? 5 : 12,
              paddingBlock: compact ? 6 : 16,
            }}
          >
            {Array.from({ length: compact ? 4 : 6 }).map((_, i) => (
              <span
                key={i}
                style={{
                  width: compact ? 4 : 8,
                  height: compact ? 4 : 8,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.72)',
                  border: `1px solid ${preset.border}`,
                }}
              />
            ))}
          </div>
        )}

        {/* Top binder holes (for folded sticky) */}
        {isFold && (
          <div
            className="absolute left-0 right-0 flex justify-between"
            style={{
              top: compact ? 5 : 11,
              paddingInline: compact ? 7 : 16,
            }}
          >
            {Array.from({ length: 5 }).map((_, i) => (
              <span
                key={i}
                style={{
                  width: compact ? 4 : 8,
                  height: compact ? 4 : 8,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.78)',
                  border: `1px solid ${preset.border}`,
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Folded corner flap */}
      {isFold && (
        <svg
          width={foldSize}
          height={foldSize}
          viewBox={`0 0 ${foldSize} ${foldSize}`}
          className="absolute bottom-0 right-0"
        >
          <path
            d={`M 0 ${foldSize} L 0 0 L ${foldSize} 0 Z`}
            fill="rgba(0,0,0,0.12)"
            stroke={preset.border}
            strokeWidth={borderWidth}
            strokeLinejoin="round"
          />
        </svg>
      )}

      {/* Top spiral rings */}
      {preset.decoration === 'spiral-top' && (
        <div
          className="absolute left-0 right-0 flex justify-between"
          style={{
            top: compact ? -4 : -8,
            paddingInline: compact ? 7 : 16,
          }}
        >
          {Array.from({ length: compact ? 6 : 9 }).map((_, i) => (
            <div
              key={i}
              style={{
                width: compact ? 5 : 9,
                height: compact ? 9 : 18,
                borderRadius: 999,
                border: `${borderWidth}px solid ${preset.border}`,
                backgroundColor: 'transparent',
              }}
            />
          ))}
        </div>
      )}

      {/* Side spiral rings */}
      {preset.decoration === 'spiral-side' && (
        <div
          className="absolute top-0 bottom-0 flex flex-col justify-between"
          style={{
            left: compact ? -4 : -8,
            paddingBlock: compact ? 6 : 14,
          }}
        >
          {Array.from({ length: compact ? 5 : 8 }).map((_, i) => (
            <div
              key={i}
              style={{
                width: compact ? 9 : 18,
                height: compact ? 5 : 9,
                borderRadius: 999,
                border: `${borderWidth}px solid ${preset.border}`,
                backgroundColor: 'transparent',
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
};
