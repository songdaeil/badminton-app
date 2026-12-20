"use client";

import { Mars, Venus } from "lucide-react";

export function ProfileAvatar({
  url,
  name,
  size = 56,
  gender,
  grade,
  compact = false,
}: {
  url?: string;
  name?: string;
  size?: number;
  gender?: "M" | "F";
  grade?: "A" | "B" | "C" | "D";
  compact?: boolean;
}) {
  const label = (name ?? "").trim().slice(0, 1) || "나";
  const badge = compact ? Math.max(14, Math.round(size * 0.34)) : Math.max(18, Math.round(size * 0.36));
  const icon = Math.max(10, Math.round(badge * 0.62));
  const female = gender === "F";
  const shownGrade = grade ?? "D";
  const badgeColor = female ? "bg-[#e85d8e]" : "bg-[#2f7de1]";
  const overlap = compact ? 6 : 4;
  const hasBadges = Boolean(gender || grade);
  const hang = hasBadges ? Math.round(badge * (compact ? 0.28 : 0.78)) : 0;
  const boxWidth = size + hang;

  return (
    <span
      className="relative inline-flex shrink-0"
      style={{ width: boxWidth, height: size }}
      aria-hidden
    >
      <span
        className="inline-flex items-center justify-center overflow-hidden rounded-full bg-[#e8eef6] text-[#2f6bff] font-semibold"
        style={{ width: size, height: size, fontSize: Math.max(16, Math.round(size * 0.38)) }}
      >
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="h-full w-full object-cover" />
        ) : (
          label
        )}
      </span>
      {gender ? (
        <span
          className={`absolute -bottom-0.5 inline-flex items-center justify-center rounded-full border-2 border-white text-white ${badgeColor}`}
          style={{
            width: badge,
            height: badge,
            right: grade ? badge - overlap : 0,
          }}
        >
          {female ? <Venus size={icon} strokeWidth={2.6} /> : <Mars size={icon} strokeWidth={2.6} />}
        </span>
      ) : null}
      {grade ? (
        <span
          className={`absolute -bottom-0.5 right-0 inline-flex items-center justify-center rounded-full border-2 border-white text-white font-semibold leading-none ${badgeColor}`}
          style={{
            width: badge,
            height: badge,
            fontSize: Math.max(11, Math.round(badge * 0.56)),
          }}
        >
          {shownGrade}
        </span>
      ) : null}
    </span>
  );
}
