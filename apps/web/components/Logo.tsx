import { useId } from 'react';

/** The Nexcode app icon (gradient rounded square), from assets/brand/logo.svg. */
export function LogoIcon({ className, title }: { className?: string; title?: string }) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 512 512"
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6366F1" />
          <stop offset="1" stopColor="#06B6D4" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${id})`} />
      <path
        d="M152 364V148l208 216V148"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="52"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="300" y="392" width="88" height="28" rx="14" fill="#FFFFFF" fillOpacity="0.85" />
    </svg>
  );
}
