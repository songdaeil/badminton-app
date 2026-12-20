"use client";

import { List, Plus, UserRound } from "lucide-react";

type IconProps = { size?: number; className?: string };
type MyInfoIconProps = IconProps & { filled?: boolean };

export function NavIconGameMode({ size: s = 28, className }: IconProps) {
  return <Plus size={s} strokeWidth={2.25} className={className} aria-hidden />;
}

export function NavIconGameList({ size: s = 28, className }: IconProps) {
  return <List size={s} strokeWidth={2.25} className={className} aria-hidden />;
}

export function NavIconMyInfo({ size: s = 28, className, filled }: MyInfoIconProps) {
  return (
    <UserRound
      size={s}
      strokeWidth={2.25}
      className={className}
      fill={filled ? "currentColor" : "none"}
      aria-hidden
    />
  );
}
