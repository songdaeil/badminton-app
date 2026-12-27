"use client";

import { deleteUser } from "firebase/auth";
import { doc, runTransaction } from "firebase/firestore";
import { ensureFirebase, getAuthInstance, getDb } from "@/lib/firebase";
import { getSharedGameIdsByUid, parseListFromDoc, prepareUnlink } from "@/lib/sync";

const loginAgain = "보안을 위해 로그아웃한 뒤 카카오로 다시 로그인하고 탈퇴해 주세요.";

export async function deleteCurrentAccount(): Promise<{ ok: boolean; message?: string }> {
  const ok = await ensureFirebase();
  const auth = getAuthInstance();
  const db = getDb();
  const user = auth?.currentUser;
  if (!ok || !auth || !db || !user) return { ok: false, message: "로그인이 필요합니다." };

  const uid = user.uid;
  let restore: (() => Promise<boolean>) | undefined;
  try {
    // 토큰을 새로 발급받아도 최초 인증 시각은 유지된다. 재로그인이 필요하면 쓰기 전 중단한다.
    const token = await user.getIdTokenResult(true);
    const age = Date.parse(token.issuedAtTime) - Date.parse(token.authTime);
    const started = Date.now();
    const recent = () => Number.isFinite(age) && age >= 0 && age + Date.now() - started < 120_000;
    if (!recent()) return { ok: false, message: loginAgain };
    const owned = new Set(await getSharedGameIdsByUid(uid));
    restore = await runTransaction(db, async tx => {
      const listRef = doc(db, "userGameLists", uid);
      const refs = [listRef, doc(db, "users", uid), ...[...owned].map(id => doc(db, "sharedGames", id))];
      const before = await Promise.all(refs.map(ref => tx.get(ref)));
      const entries = parseListFromDoc(before[0].data());
      const joined = new Set(entries.flatMap(e => e.shareId && !owned.has(e.shareId) ? [e.shareId] : []));
      const changes = await Promise.all([...joined].map(id => prepareUnlink(tx, db, id, uid)));
      if (!recent() || auth.currentUser?.uid !== uid) throw Error(loginAgain);
      for (const change of changes) change?.apply();
      const removed = refs.flatMap((ref, i) => {
        const data = before[i].data();
        if (!data) return [];
        tx.delete(ref);
        return [{ ref, data }];
      });

      // Auth와 Firestore는 한 트랜잭션으로 묶을 수 없다. 같은 세션이 유효할 때만 복원한다.
      return async () => {
        if (auth.currentUser?.uid !== uid) return false;
        await user.getIdTokenResult(true);
        return runTransaction(db, async rollback => {
          const now = await Promise.all(removed.map(row => rollback.get(row.ref)));
          const undo = await Promise.all(changes.map(change => change?.restore(rollback)));
          removed.forEach(({ ref, data }, i) => {
            if (!now[i].exists()) rollback.set(ref, data);
          });
          for (const apply of undo) apply?.();
          return now.every(snap => !snap.exists()) && changes.every((change, i) => !change || undo[i]);
        });
      };
    });
    await deleteUser(user);
    return { ok: true };
  } catch (error) {
    if (restore && !await restore().catch(() => false)) {
      return { ok: false, message: "계정 삭제가 중단됐습니다. 일부 데이터 복원 여부를 확인하지 못했습니다. 다시 로그인해 경기 목록을 확인하세요." };
    }
    if ((error as { code?: string }).code === "auth/requires-recent-login") return { ok: false, message: loginAgain };
    return { ok: false, message: error instanceof Error && error.message === loginAgain
      ? loginAgain : "탈퇴를 완료하지 못했습니다. 연결을 확인하고 다시 시도하세요." };
  }
}
