"use client";

import { doc, increment, serverTimestamp, setDoc } from "firebase/firestore";
import { ensureFirebase, getAuthInstance, getDb } from "@/lib/firebase";

const VISIT_DAY_KEY = "badminton_visit_day";

export function seoulDayKey(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export async function recordAppVisit(): Promise<void> {
  if (typeof window === "undefined") return;
  const day = seoulDayKey();
  try {
    if (localStorage.getItem(VISIT_DAY_KEY) === day) return;
  } catch {
    return;
  }
  const ok = await ensureFirebase();
  const db = getDb();
  if (!ok || !db) return;
  try {
    await setDoc(
      doc(db, "appStats", day),
      { visits: increment(1), updatedAt: serverTimestamp() },
      { merge: true }
    );
    try {
      localStorage.setItem(VISIT_DAY_KEY, day);
    } catch {}
  } catch (e) {
    console.error("[Stats] 접속 기록 실패:", e);
  }
}

export async function recordAppUsage(uid: string | null | undefined): Promise<void> {
  if (!uid) return;
  const ok = await ensureFirebase();
  const db = getDb();
  const authUid = getAuthInstance()?.currentUser?.uid;
  if (!ok || !db || authUid !== uid) return;
  try {
    await setDoc(
      doc(db, "appStats", seoulDayKey(), "users", uid),
      { at: serverTimestamp() },
      { merge: true }
    );
  } catch (e) {
    console.error("[Stats] 사용 기록 실패:", e);
  }
}
