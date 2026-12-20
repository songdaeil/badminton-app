"use client";

import { useMemo, useState } from "react";
import type { FriendPerson } from "@/app/types";
import { ProfileAvatar } from "./ProfileAvatar";

export function FriendPicker({
  friends,
  recent,
  takenNames,
  onClose,
  onConfirm,
}: {
  friends: FriendPerson[];
  recent: FriendPerson[];
  takenNames: string[];
  onClose: () => void;
  onConfirm: (picked: FriendPerson[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"friends" | "recent">("friends");
  const [picked, setPicked] = useState<string[]>([]);
  const taken = useMemo(() => new Set(takenNames), [takenNames]);
  const source = tab === "friends" ? friends : recent;
  const visible = source.filter((p) => p.name.includes(query.trim()) && !taken.has(p.name));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-t-3xl max-w-md w-full p-4 space-y-3 max-h-[80vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <p className="text-xl font-semibold text-slate-800 text-center">친구에서 넣기</p>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="이름 찾기"
          aria-label="이름 찾기"
          className="w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-white text-lg"
        />
        <div className="flex gap-2">
          <button type="button" onClick={() => setTab("friends")} className={`flex-1 min-h-12 rounded-2xl text-lg btn-tap ${tab === "friends" ? "bg-[#0071e3] text-white" : "bg-slate-100 text-slate-700"}`}>
            친구
          </button>
          <button type="button" onClick={() => setTab("recent")} className={`flex-1 min-h-12 rounded-2xl text-lg btn-tap ${tab === "recent" ? "bg-[#0071e3] text-white" : "bg-slate-100 text-slate-700"}`}>
            최근
          </button>
        </div>
        {visible.length === 0 ? (
          <p className="text-lg text-slate-600 text-center py-3">넣을 사람이 없습니다.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visible.map((person) => {
              const on = picked.includes(person.id);
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => setPicked((prev) => (on ? prev.filter((id) => id !== person.id) : [...prev, person.id]))}
                    className="w-full min-h-12 flex items-center gap-3 py-2 text-left btn-tap"
                  >
                    <span className={`w-7 h-7 rounded-lg border-2 ${on ? "bg-[#0071e3] border-[#0071e3]" : "border-slate-300"}`} />
                    <ProfileAvatar name={person.name} gender={person.gender} grade={person.grade} size={60} />
                    <span className="text-lg text-slate-800">{person.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button
          type="button"
          onClick={() => {
            const all = [...friends, ...recent];
            const chosen = picked
              .map((id) => all.find((p) => p.id === id))
              .filter((p): p is FriendPerson => Boolean(p));
            onConfirm(chosen);
          }}
          className="w-full min-h-12 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] btn-tap"
        >
          넣기
        </button>
        <button type="button" onClick={onClose} className="w-full min-h-12 rounded-2xl text-lg bg-slate-100 text-slate-700">
          닫기
        </button>
      </div>
    </div>
  );
}
