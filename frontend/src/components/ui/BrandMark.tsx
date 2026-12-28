interface BrandMarkProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_MAP = {
  sm: 'h-7 w-7 rounded-[6px]',
  md: 'h-8 w-8 rounded-[7px]',
  lg: 'h-10 w-10 rounded-[9px]',
};

/**
 * Corporate geometric "TF" monogram centered on a 64x64 integer grid (16..48 bounds):
 * flat monochrome white architecture with a single petrol-teal (#4DB8CC)
 * terminal execution square aligned flush with the top crossbar.
 */
export function BrandMark({ className = '', size = 'md' }: BrandMarkProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden bg-ink ring-1 ring-inset ring-black/10 ${SIZE_MAP[size]} ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" fill="none" className="h-full w-full">
        <path
          d="M16 16H48V19.4L44.6 22.8H31.5V30.4H24.5V22.8H16V16Z"
          fill="#FFFFFF"
        />
        <path
          d="M24.5 34H30.3L34.3 30H39.8V35.8H36.6L31.5 40.9V48H24.5V34Z"
          fill="#FFFFFF"
        />
        <rect x="42.2" y="30" width="5.8" height="5.8" fill="#4DB8CC" />
      </svg>
    </span>
  );
}
