"use client";

import {
  addDoc, collection, doc, getDoc, getDocs, onSnapshot, query, runTransaction,
  serverTimestamp, where, type Transaction, type Firestore,
} from "firebase/firestore";
import type { Match } from "@/app/types";
import type { GameData } from "@/lib/game-storage";
import { applyGameEdit, type PendingEdit } from "@/lib/game-edit";
import { ensureFirebase, getAuthInstance, getDb } from "@/lib/firebase";
import { clearTieScores, gameHasRecordedScore } from "@/lib/match-stats";

const COLLECTION = "sharedGames";
const USER_GAME_LIST_COLLECTION = "userGameLists";

/** UID별 경기 목록 항목 (id = 로컬 경기 id, shareId = Firestore 공유 문서 id) */
export interface GameListEntry {
  id: string;
  shareId: string | null;
}

/** Firestore는 undefined 미지원. JSON 직렬화로 깊은 복사 후 undefined → null 치환해 데이터 누락 방지 */
function toStoredData(data: GameData): Record<string, unknown> {
  const rest = { ...data };
  delete rest.shareId;
  const json = JSON.stringify({ ...rest, matches: clearTieScores(data.matches) }, (_key, value) => (value === undefined ? null : value));
  return JSON.parse(json) as Record<string, unknown>;
}

/** 만든이와 명단에 연동된 계정. 참여 경기 목록 복구에 쓴다. */
export function collectParticipantUids(data: GameData): string[] {
  const ids = new Set<string>();
  if (typeof data.createdByUid === "string" && data.createdByUid) ids.add(data.createdByUid);
  for (const member of data.members ?? []) {
    if (typeof member.linkedUid === "string" && member.linkedUid) ids.add(member.linkedUid);
  }
  return Array.from(ids);
}

function sharedGameDoc(data: GameData, createdByUid?: string | null) {
  return {
    gameData: toStoredData(data),
    updatedAt: serverTimestamp(),
    createdByUid: createdByUid ?? data.createdByUid ?? null,
    participantUids: collectParticipantUids(data),
  };
}

function fromStored(shareId: string, raw: unknown): GameData | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.members) || !Array.isArray(o.matches)) return null;
  return { ...o, members: o.members, matches: clearTieScores(o.matches as Match[]), shareId } as GameData;
}

export function isSyncAvailable(): boolean {
  return getDb() != null;
}

export async function getSharedGame(shareId: string): Promise<GameData | null> {
  const ok = await ensureFirebase();
  const db = getDb();
  if (!ok || !db) return null;
  try {
    const ref = doc(db, COLLECTION, shareId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data();
    return fromStored(shareId, data?.gameData);
  } catch {
    throw Error("경기를 불러오지 못했습니다.");
  }
}

/** sharedGames 컬렉션에 addDoc으로 새 문서 추가. 반환: 새 문서 id (실패 시 null) */
export async function addSharedGame(data: GameData): Promise<string | null> {
  const ok = await ensureFirebase();
  const db = getDb();
  if (!ok || !db) {
    console.warn("[Firebase] addSharedGame: 초기화되지 않음. .env.local 확인 후 서버 재시작.");
    return null;
  }
  try {
    const colRef = collection(db, COLLECTION);
    const docRef = await addDoc(colRef, sharedGameDoc(data, data.createdByUid ?? null));
    return docRef.id;
  } catch (e) {
    console.error("[Firebase] addSharedGame 실패:", e);
    return null;
  }
}

export type WriteOutcome =
  | { status: "saved"; game: GameData }
  | { status: "rejected"; message: string; game?: GameData }
  | { status: "deleted" }
  | { status: "retry" };

export async function commitGameEdit(shareId: string, item: PendingEdit, uid: string): Promise<WriteOutcome> {
  const db = getDb();
  if (!db || getAuthInstance()?.currentUser?.uid !== uid) return { status: "retry" };
  try {
    return await runTransaction<WriteOutcome>(db, async tx => {
      const ref = doc(db, COLLECTION, shareId);
      const snap = await tx.get(ref);
      if (!snap.exists()) return { status: "deleted" };
      const remote = fromStored(shareId, snap.data().gameData);
      if (!remote) return { status: "rejected", message: "경기 데이터를 확인할 수 없습니다." };
      if (getAuthInstance()?.currentUser?.uid !== uid) return { status: "retry" };
      const { game, error } = applyGameEdit(remote, item, uid);
      if (error) return { status: "rejected", message: error, game: remote };
      if (game === remote) return { status: "saved", game };
      game.revision = (remote.revision ?? 0) + 1;
      tx.set(ref, sharedGameDoc(game, snap.data().createdByUid));
      return { status: "saved", game };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "permission-denied") {
      return { status: "rejected", message: "저장 권한이 없습니다. 명단을 확인해 주세요." };
    }
    return { status: "retry" };
  }
}

// 모든 문서 읽기를 끝낸 뒤 쓰기를 예약하고, 인증 계정 삭제 실패 시 이전 상태를 복구한다.
export async function prepareUnlink(tx: Transaction, db: Firestore, shareId: string, uid: string) {
  const ref = doc(db, COLLECTION, shareId);
  const snap = await tx.get(ref);
  if (!snap.exists()) return;
  const remote = fromStored(shareId, snap.data().gameData);
  if (!remote) throw Error("경기 정보를 확인할 수 없습니다.");
  if (!remote.members.some(m => m.linkedUid === uid)) return;
  const members = gameHasRecordedScore(remote.matches)
    ? remote.members.map(m => m.linkedUid === uid ? { ...m, linkedUid: undefined } : m)
    : remote.members.filter(m => m.linkedUid !== uid);
  const merged = { ...remote, members, revision: (remote.revision ?? 0) + 1 };
  const before = snap.data();
  return {
    apply: () => tx.set(ref, sharedGameDoc(merged, before.createdByUid)),
    async restore(rollback: Transaction) {
      const current = await rollback.get(ref);
      if (!current.exists() || current.data().gameData?.revision !== merged.revision) return;
      return () => rollback.set(ref, {
        ...before,
        gameData: { ...before.gameData, revision: merged.revision + 1 },
        updatedAt: serverTimestamp(),
      });
    },
  };
}

export async function leaveGame(uid: string, shareId: string, owner: boolean, onRoster: boolean) {
  const db = getDb();
  if (!db || uid !== getAuthInstance()?.currentUser?.uid) throw Error("로그인이 필요합니다.");
  await runTransaction(db, async tx => {
    const listRef = doc(db, USER_GAME_LIST_COLLECTION, uid);
    const list = parseListFromDoc((await tx.get(listRef)).data());
    if (owner) tx.delete(doc(db, COLLECTION, shareId));
    else if (onRoster) (await prepareUnlink(tx, db, shareId, uid))?.apply();
    tx.set(listRef, { list: list.filter(e => e.shareId !== shareId), updatedAt: serverTimestamp() });
  });
}

/** sharedGames 컬렉션에서 해당 UID가 만든 문서 id(shareId) 목록 조회. */
export async function getSharedGameIdsByUid(uid: string): Promise<string[]> {
  const ok = await ensureFirebase();
  const db = getDb();
  if (!ok || !db) throw Error("경기 목록을 확인할 수 없습니다.");
  const snap = await getDocs(query(collection(db, COLLECTION), where("createdByUid", "==", uid)));
  if (snap.metadata?.fromCache) throw Error("경기 목록을 확인할 수 없습니다.");
  return snap.docs.map(d => d.id);
}


/** UID별 경기 목록 조회 */
export async function getUserGameList(uid: string): Promise<GameListEntry[]> {
  const ok = await ensureFirebase();
  const db = getDb();
  if (!ok || !db) throw Error("내 목록을 확인할 수 없습니다.");
  const snap = await getDoc(doc(db, USER_GAME_LIST_COLLECTION, uid));
  if (snap.metadata?.fromCache) throw Error("목록의 최신 상태를 확인할 수 없습니다.");
  return parseListFromDoc(snap.data());
}

/** 계정별 목차와 서버에 존재하는 내 경기만 합친다. */
export async function getGameListForUid(uid: string): Promise<GameListEntry[]> {
  const [list, createdShareIds] = await Promise.all([
    getUserGameList(uid),
    getSharedGameIdsByUid(uid),
  ]);
  const mine: GameListEntry[] = [...list];
  const existingShareIds = new Set(mine.map((e) => e.shareId).filter((s): s is string => typeof s === "string" && s.length > 0));
  for (const shareId of createdShareIds) {
    if (!existingShareIds.has(shareId)) {
      mine.push({ id: shareId, shareId });
      existingShareIds.add(shareId);
    }
  }
  return mine;
}

export function parseListFromDoc(data: unknown): GameListEntry[] {
  if (!data || typeof data !== "object") return [];
  const list = (data as { list?: unknown }).list;
  if (!Array.isArray(list)) throw Error("경기 목록 형식을 확인하세요.");
  return list
    .filter((e: unknown) => e && typeof e === "object" && typeof (e as { id?: unknown }).id === "string")
    .map((e: { id: string; shareId?: string | null }) => ({
      id: e.id,
      shareId: typeof e.shareId === "string" ? e.shareId : null,
    }));
}

/** shareId 기준으로 중복 제거 (동일 shareId는 첫 항목만 유지). */
function dedupeByShareId(entries: GameListEntry[]): GameListEntry[] {
  const seen = new Set<string>();
  return entries.filter((e) => {
    if (e.shareId) {
      if (seen.has(e.shareId)) return false;
      seen.add(e.shareId);
    }
    return true;
  });
}

export async function enrollSharedGame(uid: string, entry: GameListEntry) {
  const db = getDb();
  if (!db || !entry.shareId || getAuthInstance()?.currentUser?.uid !== uid) throw Error("로그인이 필요합니다.");
  const ref = doc(db, USER_GAME_LIST_COLLECTION, uid);
  await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    const list = parseListFromDoc(snap.data());
    if (list.some(e => e.shareId === entry.shareId)) return;
    tx.set(ref, { list: dedupeByShareId([...list, entry]), updatedAt: serverTimestamp() });
  });
}

/** UID별 경기 목록 실시간 구독 */
export function subscribeUserGameList(
  uid: string,
  onData: (entries: GameListEntry[]) => void,
  onError?: (err: Error) => void
): (() => void) | null {
  const db = getDb();
  if (!db) return null;
  try {
    const ref = doc(db, USER_GAME_LIST_COLLECTION, uid);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.metadata?.fromCache && !snap.exists()) return;
        onData(parseListFromDoc(snap.data()));
      },
      (err) => onError?.(err)
    );
    return () => unsub();
  } catch {
    return null;
  }
}

/** 구독 해제 함수. 문서가 삭제되면 onDeleted를 한 번 호출한다. */
export function subscribeSharedGame(
  shareId: string,
  onData: (data: GameData) => void,
  onError?: (err: Error) => void,
  onDeleted?: () => void
): (() => void) | null {
  const db = getDb();
  if (!db) return null;
  try {
    const ref = doc(db, COLLECTION, shareId);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          if (!snap.metadata?.fromCache && !snap.metadata?.hasPendingWrites) onDeleted?.();
          return;
        }
        const gameData = fromStored(shareId, snap.data()?.gameData);
        if (gameData) onData(gameData);
      },
      (err) => onError?.(err)
    );
    return () => unsub();
  } catch {
    return null;
  }
}
