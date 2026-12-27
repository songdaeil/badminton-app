"use client";

import Image from "next/image";

export function WhistleIcon({ className }: { className?: string }) {
  return (
    <Image unoptimized width={127} height={98}
      src="/whistle-mark.png"
      alt=""
      aria-hidden
      className={className}
    />
  );
}
