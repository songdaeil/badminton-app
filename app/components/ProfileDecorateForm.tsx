"use client";

import { useRef } from "react";
import type { Grade } from "@/app/types";
import type { MyInfo } from "@/lib/game-storage";
import { compressAvatar } from "@/lib/avatar";
import { ProfileAvatar } from "./ProfileAvatar";

export function ProfileDecorateForm({
  info,
  phoneLabel,
  onChange,
  onError,
}: {
  info: MyInfo;
  phoneLabel: string;
  onChange: (next: MyInfo) => void;
  onError: (message: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="btn-tap"
          aria-label="사진 고르기"
        >
          <ProfileAvatar url={info.profileImageUrl} name={info.name} gender={info.gender} grade={info.grade ?? "D"} size={96} linked />
        </button>
        <div className="min-w-0">
          <p className="text-lg font-medium text-slate-800">사진</p>
          <p className="text-base text-slate-600">사진을 누르면 바꿉니다.</p>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="프로필 사진"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              const url = await compressAvatar(file);
              onChange({ ...info, profileImageUrl: url });
            } catch (err) {
              onError(err instanceof Error ? err.message : "사진을 넣지 못했습니다.");
            }
          }}
        />
      </div>

      <label className="block space-y-1">
        <span className="text-lg font-medium text-slate-700">이름</span>
        <input
          type="text"
          value={info.name}
          onChange={(e) => onChange({ ...info, name: e.target.value })}
          placeholder="이름"
          className="w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-white text-lg"
          aria-label="이름"
        />
      </label>

      <div className="space-y-1">
        <p className="text-lg font-medium text-slate-700">성별</p>
        <div className="flex gap-2">
          {([
            { id: "M" as const, label: "남자" },
            { id: "F" as const, label: "여자" },
          ]).map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => onChange({ ...info, gender: g.id })}
              className={`keep-line flex-1 min-h-12 rounded-2xl text-lg font-medium btn-tap ${
                info.gender === g.id ? "bg-[#0071e3] text-white" : "bg-slate-100 text-slate-700"
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      <label className="block space-y-1">
        <span className="text-lg font-medium text-slate-700">클럽</span>
        <input
          type="text"
          value={info.clubName ?? ""}
          onChange={(e) => onChange({ ...info, clubName: e.target.value })}
          placeholder="클럽 이름, 없어도 됩니다"
          className="w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-white text-lg"
          aria-label="클럽 이름"
        />
      </label>

      <div className="space-y-1">
        <p className="text-lg font-medium text-slate-700">급수</p>
        <p className="text-base text-slate-500">A가 가장 높고, D가 처음입니다.</p>
        <div className="grid grid-cols-4 gap-2">
          {(["A", "B", "C", "D"] as Grade[]).map((grade) => (
            <button
              key={grade}
              type="button"
              onClick={() => onChange({ ...info, grade })}
              className={`min-h-12 rounded-2xl text-lg font-semibold btn-tap ${
                (info.grade ?? "D") === grade ? "bg-[#0071e3] text-white" : "bg-slate-100 text-slate-700"
              }`}
            >
              {grade}
            </button>
          ))}
        </div>
      </div>

      <label className="block space-y-1">
        <span className="text-lg font-medium text-slate-700">생년월일</span>
        <input
          type="date"
          value={info.birthDate ?? ""}
          onChange={(e) => onChange({ ...info, birthDate: e.target.value || undefined })}
          className="w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-white text-lg"
          aria-label="생년월일"
        />
        <span className="text-base text-slate-500">없어도 시작할 수 있습니다.</span>
      </label>

      <label className="block space-y-1">
        <span className="text-lg font-medium text-slate-700">전화번호</span>
        <input
          type="tel"
          value={phoneLabel}
          readOnly
          className="w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-slate-100 text-lg"
          aria-label="전화번호"
        />
      </label>
    </div>
  );
}
