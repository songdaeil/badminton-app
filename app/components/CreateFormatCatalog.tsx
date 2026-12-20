"use client";

import { FORMAT_CATALOG } from "@/lib/game-logic";
import { FormatModeIcon } from "@/app/components/format-mode-icons";

type Props = {
  disabled?: boolean;
  onSelectGame: (modeId: string) => void;
};

export function CreateFormatCatalog({ disabled, onSelectGame }: Props) {
  return (
    <div className="space-y-2 px-1 pb-2">
      <p className="px-1 text-lg font-semibold text-[#1d1d1f]">경기</p>
      {[...FORMAT_CATALOG].sort((a, b) => Number(b.ready === true) - Number(a.ready === true)).map((mode) => {
        const ready = mode.ready === true;
        return (
          <button
            key={mode.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelectGame(mode.id)}
            className={`w-full rounded-2xl px-4 py-3 text-left btn-tap disabled:opacity-60 ${
              ready
                ? "bg-white border border-[#d7e0ec]"
                : "bg-[#f7faff] border border-[#e8eef6]"
            }`}
          >
            <span className="flex items-center gap-2">
              <span
                className={`flex h-[4.5rem] w-[4.5rem] shrink-0 items-center justify-center rounded-2xl p-0.5 ${
                  ready ? "bg-[#e8f1ff] text-[#0071e3]" : "bg-slate-100 text-slate-400"
                }`}
              >
                <FormatModeIcon modeId={mode.id} className="h-full w-full" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className={`keep-line text-xl font-semibold ${ready ? "text-[#1d1d1f]" : "text-slate-500"}`}>
                    {mode.label}
                  </span>
                  {!ready && (
                    <span className="shrink-0 text-base text-slate-500">준비 중</span>
                  )}
                </span>
                <span className="mt-0.5 block text-base text-slate-600 leading-snug">
                  {ready ? `${mode.minPlayers}명부터 ${mode.maxPlayers}명까지 칩니다.` : mode.summary}
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
