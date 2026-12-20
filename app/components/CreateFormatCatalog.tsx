"use client";

import type { ReactNode } from "react";
import { ClipboardPaste, LayoutGrid, UserPlus } from "lucide-react";

type Props = {
  disabled?: boolean;
  onStartCourt: () => void;
  onStartPaste: () => void;
  onStartSignup: () => void;
};

function IconTile({ children, tone }: { children: ReactNode; tone: "light" | "solid" }) {
  return (
    <span
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
        tone === "solid" ? "bg-white/20 text-white" : "bg-[#e8f1ff] text-[#0071e3]"
      }`}
    >
      {children}
    </span>
  );
}

export function CreateFormatCatalog({
  disabled,
  onStartCourt,
  onStartPaste,
  onStartSignup,
}: Props) {
  return (
    <div className="space-y-2 px-1 pb-2">
      <div className="rounded-2xl bg-white px-4 py-3 border border-[#d7e0ec]">
        <div className="flex items-center gap-3">
          <IconTile tone="light">
            <LayoutGrid size={22} strokeWidth={2.25} aria-hidden />
          </IconTile>
          <div className="min-w-0">
            <p className="keep-line text-xl font-semibold text-[#1d1d1f]">다인 순환전</p>
            <p className="mt-0.5 text-base text-slate-600 leading-snug">4명부터 12명까지 칩니다.</p>
          </div>
        </div>
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={onStartCourt}
        className="w-full rounded-2xl px-4 py-3 text-left bg-[#0071e3] text-white btn-tap disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <IconTile tone="solid">
            <LayoutGrid size={22} strokeWidth={2.25} aria-hidden />
          </IconTile>
          <span className="min-w-0">
            <p className="keep-line text-xl font-semibold">코트에서 바로 시작</p>
            <p className="mt-0.5 text-base text-white/90 leading-snug">친구를 넣고 대진을 만듭니다.</p>
          </span>
        </span>
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onStartPaste}
        className="w-full rounded-2xl px-4 py-3 text-left bg-white border-2 border-[#0071e3] text-[#0071e3] btn-tap disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <IconTile tone="light">
            <ClipboardPaste size={22} strokeWidth={2.25} aria-hidden />
          </IconTile>
          <span className="min-w-0">
            <p className="keep-line text-xl font-semibold">명단 붙여 넣기</p>
            <p className="mt-0.5 text-base text-slate-600 leading-snug">단톡 이름을 붙여 넣습니다.</p>
          </span>
        </span>
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onStartSignup}
        className="w-full rounded-2xl px-4 py-3 text-left bg-white border-2 border-[#0071e3] text-[#0071e3] btn-tap disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <IconTile tone="light">
            <UserPlus size={22} strokeWidth={2.25} aria-hidden />
          </IconTile>
          <span className="min-w-0">
            <p className="keep-line text-xl font-semibold">신청 받아 모으기</p>
            <p className="mt-0.5 text-base text-slate-600 leading-snug">빈 자리를 열어 받습니다.</p>
          </span>
        </span>
      </button>

      <p className="px-1 text-base text-slate-500">다른 경기 방식은 준비 중입니다.</p>
    </div>
  );
}
