"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { onAuthStateChanged } from "firebase/auth";
import { ensureFirebase, getAuthInstance } from "@/lib/firebase";
import { isAdminUid } from "@/lib/admin";
import { loadAdminStats, type AdminStats } from "@/lib/admin-stats";

export default function AdminPage() {
  const [ready, setReady] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;
    ensureFirebase().then(() => {
      if (cancelled) return;
      const auth = getAuthInstance();
      if (!auth) {
        setReady(true);
        return;
      }
      unsub = onAuthStateChanged(auth, (user) => {
        setUid(user?.phoneNumber ? user.uid : null);
        setReady(true);
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);

  useEffect(() => {
    if (!ready || !isAdminUid(uid)) return;
    let cancelled = false;
    loadAdminStats()
      .then((next) => {
        if (!cancelled) setStats(next);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "통계를 불러오지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, [ready, uid]);

  if (!ready) {
    return (
      <div className="min-h-dvh bg-[#f3f6fb] flex items-center justify-center">
        <p className="text-base font-medium text-[#6e6e73]">들어가는 중...</p>
      </div>
    );
  }

  if (!uid) {
    return (
      <div className="min-h-dvh bg-[#f3f6fb] text-[#1d1d1f] flex flex-col items-center justify-center px-4">
        <p className="text-lg font-medium">로그인이 필요합니다.</p>
        <Link href="/" className="mt-4 text-lg font-medium text-[#0071e3]">돌아가기</Link>
      </div>
    );
  }

  if (!isAdminUid(uid)) {
    return (
      <div className="min-h-dvh bg-[#f3f6fb] text-[#1d1d1f] flex flex-col items-center justify-center px-4">
        <p className="text-lg font-medium">관리자만 볼 수 있습니다.</p>
        <Link href="/" className="mt-4 text-lg font-medium text-[#0071e3]">돌아가기</Link>
      </div>
    );
  }

  const rows = stats
    ? [
        ["회원 수", stats.members],
        ["경기 수", stats.games],
        ["진행 중 경기", stats.ongoingGames],
        ["끝난 경기", stats.finishedGames],
        ["오늘 접속", stats.todayVisits],
        ["이번 주 접속", stats.weekVisits],
        ["오늘 사용", stats.todayUsers],
      ]
    : [];

  return (
    <div className="min-h-dvh bg-[#f3f6fb] text-[#1d1d1f] px-4 py-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="keep-line text-3xl font-bold tracking-tight">관리</h1>
          <Link href="/" className="keep-line text-lg font-medium text-[#0071e3]">돌아가기</Link>
        </div>
        {error ? <p className="text-lg text-amber-700">{error}</p> : null}
        {!stats && !error ? <p className="text-lg text-slate-600">숫자를 불러오는 중...</p> : null}
        {stats ? (
          <div className="overflow-hidden rounded-2xl border border-[#d7e0ec] bg-white">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3 border-b border-[#e8eef6] px-4 py-3 last:border-b-0">
                <p className="text-lg text-slate-700">{label}</p>
                <p className="text-2xl font-bold tabular-nums">{value}</p>
              </div>
            ))}
          </div>
        ) : null}
        <p className="mt-3 text-base leading-snug text-slate-500">접속과 사용은 이 기능을 넣은 뒤부터 쌓입니다. 관리자 기록은 빠집니다.</p>
      </div>
    </div>
  );
}
