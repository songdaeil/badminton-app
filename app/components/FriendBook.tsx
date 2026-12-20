"use client";

import { useState } from "react";
import type { FriendPerson, Grade } from "@/app/types";
import { ProfileAvatar } from "./ProfileAvatar";

export function FriendBook({
  friends,
  recent,
  onChange,
}: {
  friends: FriendPerson[];
  recent: FriendPerson[];
  onChange: (next: FriendPerson[]) => void;
}) {
  const [name, setName] = useState("");
  const [gender, setGender] = useState<"M" | "F">("M");
  const [grade, setGrade] = useState<Grade>("D");
  const [adding, setAdding] = useState(false);

  const addFriend = (person: Omit<FriendPerson, "id">) => {
    const trimmed = person.name.trim();
    if (!trimmed) return;
    if (friends.some((f) => f.name === trimmed)) return;
    onChange([
      ...friends,
      { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: trimmed, gender: person.gender, grade: person.grade },
    ]);
  };

  const recentOnly = recent.filter((p) => !friends.some((f) => f.name === p.name));

  return (
    <div className="space-y-3">
      {adding ? (
        <div className="space-y-2 rounded-2xl bg-[#f7faff] p-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="친구 이름"
            aria-label="친구 이름"
            className="w-full min-h-12 px-3 py-2 rounded-xl border border-[#d7e0ec] bg-white text-lg"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setGender("M")}
              className={`flex-1 min-h-12 rounded-xl text-lg font-medium btn-tap ${gender === "M" ? "bg-[#0071e3] text-white" : "bg-white text-slate-700 border border-[#d7e0ec]"}`}
            >
              남자
            </button>
            <button
              type="button"
              onClick={() => setGender("F")}
              className={`flex-1 min-h-12 rounded-xl text-lg font-medium btn-tap ${gender === "F" ? "bg-[#0071e3] text-white" : "bg-white text-slate-700 border border-[#d7e0ec]"}`}
            >
              여자
            </button>
          </div>
          <p className="text-base text-slate-600">급수: A가 가장 높고, D가 처음입니다.</p>
          <div className="grid grid-cols-4 gap-2">
            {(["A", "B", "C", "D"] as Grade[]).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGrade(g)}
                className={`min-h-12 rounded-xl text-lg font-semibold btn-tap ${grade === g ? "bg-[#0071e3] text-white" : "bg-white text-slate-700 border border-[#d7e0ec]"}`}
              >
                {g}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              addFriend({ name, gender, grade });
              setName("");
              setAdding(false);
            }}
            className="w-full min-h-12 rounded-xl text-lg font-semibold text-white bg-[#0071e3] btn-tap"
          >
            친구 넣기
          </button>
          <button
            type="button"
            onClick={() => {
              setName("");
              setAdding(false);
            }}
            className="w-full min-h-12 rounded-xl text-lg font-medium text-slate-700 bg-white border border-[#d7e0ec] btn-tap"
          >
            취소
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full min-h-12 rounded-xl text-lg font-semibold text-[#0071e3] bg-white border-2 border-[#0071e3] btn-tap"
        >
          친구 넣기
        </button>
      )}

      {friends.length === 0 ? (
        <p className="text-base text-slate-600">아직 친구가 없습니다. 친구 넣기를 눌러 이름을 적으세요.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {friends.map((friend) => (
            <li key={friend.id} className="flex items-center gap-2 py-2">
              <ProfileAvatar name={friend.name} gender={friend.gender} grade={friend.grade} size={60} />
              <span className="flex-1 min-w-0 text-lg text-slate-800 truncate">
                {friend.name}
              </span>
              <button
                type="button"
                onClick={() => onChange(friends.filter((f) => f.id !== friend.id))}
                className="min-h-12 px-4 rounded-2xl text-base text-slate-700 bg-slate-100 btn-tap"
              >
                빼기
              </button>
            </li>
          ))}
        </ul>
      )}

      {recentOnly.length > 0 && (
        <div className="space-y-1">
          <p className="text-lg font-medium text-slate-700">최근 함께한 사람</p>
          <ul className="divide-y divide-slate-100">
            {recentOnly.map((person) => (
              <li key={person.id} className="flex items-center gap-2 py-2">
                <ProfileAvatar name={person.name} gender={person.gender} grade={person.grade} size={60} />
                <span className="flex-1 min-w-0 text-lg text-slate-700 truncate">{person.name}</span>
                <button
                  type="button"
                  onClick={() => addFriend(person)}
                  className="keep-line min-h-12 px-4 rounded-2xl text-base text-[#0071e3] bg-[#0071e3]/10 btn-tap"
                >
                  친구로 저장
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
