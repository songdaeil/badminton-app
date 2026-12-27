"use client";

import { applyGameEdit, type GameEdit, type PendingEdit } from "./game-edit";
import { accountKey, gameAccount, loadGame, loadGameList, removeGameFromList, saveGame, type GameData } from "./game-storage";
import { commitGameEdit } from "./sync";

const sending = new Set<string>();
export const GAME_CHANGE = "badminton-game-change";
const queueKey = (id: string) => accountKey("pending-" + id);

function notify(id: string, message?: string, deleted = false) {
  window.dispatchEvent(new CustomEvent(GAME_CHANGE, { detail: { id, message, deleted } }));
}

function pending(id: string): PendingEdit[] {
  return JSON.parse(localStorage.getItem(queueKey(id)) ?? "[]");
}

function savePending(id: string, edits: PendingEdit[]) {
  if (edits.length) localStorage.setItem(queueKey(id), JSON.stringify(edits));
  else localStorage.removeItem(queueKey(id));
}

export function hasPending(id: string) {
  return typeof window !== "undefined" && localStorage.getItem(queueKey(id)) != null;
}

// 로컬 기본값은 마지막으로 확인한 원격 문서다. 미전송 동작은 화면에만 덧붙인다.
export function readLocalGame(id: string | null): GameData {
  const base = loadGame(id);
  const uid = gameAccount();
  if (!id || !uid || !hasPending(id)) return base;
  return pending(id).reduce((data, item) => applyGameEdit(data, item, uid).game, base);
}

export function receiveGame(id: string, data: GameData) {
  const existing = loadGame(id);
  if ((existing.revision ?? 0) > (data.revision ?? 0)) return;
  saveGame(id, data);
}

export function forgetGame(id: string) {
  savePending(id, []);
  removeGameFromList(id);
  notify(id, undefined, true);
}

export function editGame(id: string, edit: GameEdit) {
  const uid = gameAccount();
  if (!uid || !loadGame(id).shareId) return false;
  const item: PendingEdit = { id: crypto.randomUUID(), edit };
  const { error } = applyGameEdit(readLocalGame(id), item, uid);
  if (error) {
    notify(id, error);
    return false;
  }
  const jobs = pending(id);
  const tail = jobs.at(-1);
  if (edit.kind === "settings" && tail?.edit.kind === "settings" && jobs.length > 1) {
    item.edit = { ...tail.edit, ...edit, fields: { ...tail.edit.fields, ...edit.fields } };
    jobs.pop();
  }
  try {
    savePending(id, [...jobs, item]);
  } catch {
    notify(id, "기기 저장 공간이 부족합니다. 변경 내용을 저장하지 못했습니다.");
    return false;
  }
  notify(id);
  void flushGame(id, uid);
  return true;
}

async function flushGame(id: string, uid: string) {
  const key = queueKey(id);
  if (!navigator.onLine || sending.has(key) || gameAccount() !== uid) return;
  sending.add(key);
  try {
    while (gameAccount() === uid && navigator.onLine) {
      const item = pending(id)[0];
      const shareId = loadGame(id).shareId;
      if (!item || !shareId) return;
      const outcome = await commitGameEdit(shareId, item, uid);
      if (uid !== gameAccount() || loadGame(id).shareId !== shareId) return;
      if (outcome.status === "retry") {
        notify(id, "서버 저장 대기 중입니다. 연결되면 다시 시도합니다.");
        return;
      }
      if (outcome.status === "deleted") {
        forgetGame(id);
        return;
      }
      if (outcome.game) receiveGame(id, outcome.game);
      savePending(id, pending(id).filter(job => job.id !== item.id));
      notify(id, outcome.status === "rejected" ? outcome.message : undefined);
    }
  } finally {
    sending.delete(key);
  }
}

export function retryPending(uid: string) {
  if (gameAccount() !== uid) return;
  for (const id of loadGameList()) {
    if (hasPending(id)) void flushGame(id, uid);
  }
}
