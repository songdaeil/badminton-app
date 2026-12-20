"use client";

import { collection, getDocs } from "firebase/firestore";
import { ensureFirebase, getDb } from "@/lib/firebase";
import { getAdminUid } from "@/lib/admin";
import { gameStage } from "@/lib/game-flow";
import type { GameData } from "@/lib/game-storage";
import { seoulDayKey } from "@/lib/visit-log";

export type AdminStats = {
  members: number;
  games: number;
  ongoingGames: number;
  finishedGames: number;
  todayVisits: number;
  weekVisits: number;
  todayUsers: number;
};

function addDays(day: string, delta: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const utc = Date.UTC(year, month - 1, date + delta);
  return new Date(utc).toISOString().slice(0, 10);
}

function weekDayKeys(today: string): string[] {
  const [year, month, date] = today.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  const monday = addDays(today, mondayOffset);
  const keys: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const key = addDays(monday, i);
    if (key > today) break;
    keys.push(key);
  }
  return keys;
}

function asGameData(raw: unknown): Pick<GameData, "members" | "matches"> {
  if (!raw || typeof raw !== "object") return { members: [], matches: [] };
  const data = raw as { members?: GameData["members"]; matches?: GameData["matches"] };
  return {
    members: Array.isArray(data.members) ? data.members : [],
    matches: Array.isArray(data.matches) ? data.matches : [],
  };
}

export async function loadAdminStats(): Promise<AdminStats> {
  const ok = await ensureFirebase();
  const db = getDb();
  if (!ok || !db) throw new Error("통계를 불러올 수 없습니다.");

  const today = seoulDayKey();
  const weekKeys = weekDayKeys(today);
  const adminUid = getAdminUid();

  const [userSnap, gameSnap, daySnap, todayUserSnap] = await Promise.all([
    getDocs(collection(db, "users")),
    getDocs(collection(db, "sharedGames")),
    getDocs(collection(db, "appStats")),
    getDocs(collection(db, "appStats", today, "users")),
  ]);

  let ongoingGames = 0;
  let finishedGames = 0;
  let games = 0;
  for (const item of gameSnap.docs) {
    if (item.data().createdByUid === adminUid) continue;
    games += 1;
    const stage = gameStage(asGameData(item.data().gameData));
    if (stage === "끝") finishedGames += 1;
    else ongoingGames += 1;
  }

  const visitsByDay = new Map<string, number>();
  for (const item of daySnap.docs) {
    const visits = item.data().visits;
    visitsByDay.set(item.id, typeof visits === "number" ? visits : 0);
  }

  return {
    members: userSnap.docs.filter((item) => item.id !== adminUid).length,
    games,
    ongoingGames,
    finishedGames,
    todayVisits: visitsByDay.get(today) ?? 0,
    weekVisits: weekKeys.reduce((sum, day) => sum + (visitsByDay.get(day) ?? 0), 0),
    todayUsers: todayUserSnap.docs.filter((item) => item.id !== adminUid).length,
  };
}
