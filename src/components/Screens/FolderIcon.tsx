import type { FolderColor } from '../../types';

export const FOLDER_COLOR_PALETTE: Record<
  FolderColor,
  { label: string; front: string; back: string; lip: string }
> = {
  blue: { label: 'Blue', front: '#49caf3', back: '#35a7d1', lip: '#2c94ba' },
  purple: { label: 'Purple', front: '#b39fe1', back: '#947ec9', lip: '#7e69b3' },
  green: { label: 'Green', front: '#2cd17e', back: '#1eb068', lip: '#179557' },
  pink: { label: 'Pink', front: '#f293c2', back: '#d876a7', lip: '#be5f8f' },
  amber: { label: 'Amber', front: '#f4b448', back: '#d69329', lip: '#b97b1b' },
};

export const FOLDER_COLORS: FolderColor[] = ['blue', 'purple', 'green', 'pink', 'amber'];

export function FolderIcon({
  color = 'blue',
  className = 'w-[122px] h-[95px]',
}: {
  color?: FolderColor;
  className?: string;
}) {
  const palette = FOLDER_COLOR_PALETTE[color] ?? FOLDER_COLOR_PALETTE.blue;

  return (
    <svg
      viewBox="0 0 124 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Back folder tab & body */}
      <path
        d="M10 1.5H41C46.2 1.5 48.6 4.1 51.6 7.5C53.6 9.8 55.6 11 59.2 11H114C119.5 11 124 15.5 124 21V85C124 90.5 119.5 95 114 95H10C4.5 95 0 90.5 0 85V11.5C0 6 4.5 1.5 10 1.5Z"
        fill={palette.back}
      />
      {/* Subtle light edge between back flap and front pocket */}
      <rect x="3" y="15.5" width="118" height="10" rx="5" fill="#FFFFFF" fillOpacity="0.48" />
      {/* Front folder pocket */}
      <rect x="0" y="18" width="124" height="77" rx="10" fill={palette.front} />
      {/* Bottom bevel edge */}
      <path
        d="M0 84C0 89.5 4.5 94 10 94H114C119.5 94 124 89.5 124 84V85C124 90.5 119.5 95 114 95H10C4.5 95 0 90.5 0 85V84Z"
        fill={palette.lip}
      />
    </svg>
  );
}
