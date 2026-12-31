interface LogoProps {
  size?: number;
  className?: string;
}

/**
 * Minimal monochrome Folio brand mark (open folded sheet with ribbon notch).
 * Automatically adapts tile/leaf contrast across Light, Comfort, and Dark themes.
 */
export function Logo({ size = 24, className = '' }: LogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={`shrink-0 rounded-[4px] ${className}`}
      aria-hidden="true"
    >
      <rect width="512" height="512" fill="var(--btn-primary-bg)" />
      <path
        d="M 96 132 C 148 116 204 120 248 142 L 248 394 C 204 372 148 368 96 384 Z"
        fill="var(--btn-primary-fg)"
      />
      <path
        d="M 416 132 C 364 116 308 120 264 142 L 264 394 C 308 372 364 368 416 384 Z"
        fill="var(--btn-primary-fg)"
      />
      <path
        d="M 102 406 C 154 388 210 392 256 416 C 302 392 358 388 410 406"
        fill="none"
        stroke="var(--fg-muted)"
        strokeWidth="12"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 324 114 L 368 114 L 368 238 L 346 216 L 324 238 Z"
        fill="var(--btn-primary-bg)"
      />
    </svg>
  );
}
