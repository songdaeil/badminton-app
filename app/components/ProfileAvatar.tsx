"use client";

export function ProfileAvatar({
  url,
  name,
  size = 56,
}: {
  url?: string;
  name?: string;
  size?: number;
}) {
  const label = (name ?? "").trim().slice(0, 1) || "나";
  return (
    <span
      className="inline-flex items-center justify-center overflow-hidden rounded-full bg-[#e8eef6] text-[#2f6bff] font-semibold shrink-0"
      style={{ width: size, height: size, fontSize: Math.max(16, Math.round(size * 0.38)) }}
      aria-hidden
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="w-full h-full object-cover" />
      ) : (
        label
      )}
    </span>
  );
}
