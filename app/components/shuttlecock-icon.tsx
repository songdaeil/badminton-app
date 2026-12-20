"use client";

export function ShuttlecockIcon({ size = 76, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <g transform="translate(32 32) scale(1.28) translate(-32 -32) rotate(-42 32 34)">
        <path d="M23.5 44.5c0 6.2 3.8 10.5 8.5 10.5s8.5-4.3 8.5-10.5" />
        <path d="M23.5 44.5h17" />
        <path d="M24.6 48.6h14.8" />
        <path d="M26.2 52.4h11.6" />
        <path d="M25.2 44.5 14.5 14.5" />
        <path d="M28.2 44.5 24.2 10.5" />
        <path d="M32 44.5V9" />
        <path d="M35.8 44.5 39.8 10.5" />
        <path d="M38.8 44.5 49.5 14.5" />
        <path d="M15 16.2c4.6-6.2 9.4-9.2 17-9.2s12.4 3 17 9.2" />
        <path d="M19.2 23.5c3.6-3.8 7.4-5.6 12.8-5.6s9.2 1.8 12.8 5.6" />
        <path d="M23.2 31.2c2.6-2.4 5.4-3.6 8.8-3.6s6.2 1.2 8.8 3.6" />
      </g>
    </svg>
  );
}
