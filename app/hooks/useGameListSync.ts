"use client";

/**
 * 경기 목록 동기화: 해당 uid의 경기 목록(만든 경기 + 참여한 경기)을 로드·구독 후 화면에 반영.
 */

import { useCallback, useEffect, useRef } from "react";
import { createGameId, loadGame, loadGameList, removeGameFromList, saveGame, saveGameList } from "@/lib/game-storage";
import { ensureFirebase } from "@/lib/firebase";
import {
  getGameListForUid,
  getSharedGame,
  getSharedGameIdsByUid,
  getUserGameList,
  isSyncAvailable,
  mergeGameData,
  mergeUserGameList,
  setSharedGame,
  setUserGameList,
  subscribeSharedGame,
  subscribeUserGameList,
} from "@/lib/sync";
import type { GameListEntry } from "@/lib/sync";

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

/** 서버 항목 → 로컬 id 해석 (shareId 있는 항목만. shareId 없으면 무시) */
async function resolveToLocalEntries(entries: GameListEntry[]): Promise<GameListEntry[]> {
  const deduped = dedupeByShareId(entries);
  const result: GameListEntry[] = [];
  const seenLocalId = new Set<string>();
  for (const e of deduped) {
    if (e.shareId) {
      let localId = loadGameList().find((id) => loadGame(id).shareId === e.shareId);
      if (!localId) {
        const data = await getSharedGame(e.shareId);
        if (!data) continue;
        localId = createGameId();
        saveGame(localId, { ...data, shareId: e.shareId });
      }
      if (seenLocalId.has(localId)) continue;
      seenLocalId.add(localId);
      result.push({ id: localId, shareId: e.shareId });
    }
    /* shareId 없는 항목(로컬 전용)은 목록에서 제외. 모든 경기는 서버에 둠. */
  }
  return result;
}

export function useGameListSync(
  authUid: string | null,
  onListChange: () => void
): {
  syncGameListToFirebase: (opts?: { added?: string; removed?: string; removedShareId?: string }) => void;
  refreshListFromRemote: () => void;
  bumpApplyGeneration: () => void;
  refreshListDisplay: () => void;
} {
  const unsubSharedRef = useRef<(() => void)[]>([]);
  const unsubListRef = useRef<(() => void) | null>(null);
  const prevAuthUidRef = useRef<string | null>(null);
  const currentAuthUidRef = useRef<string | null>(authUid);
  currentAuthUidRef.current = authUid;
  const applyGenerationRef = useRef(0);

  const dropGameFromMyList = useCallback(
    (localId: string, shareId?: string | null) => {
      removeGameFromList(localId);
      const uid = currentAuthUidRef.current;
      if (uid && isSyncAvailable()) {
        getUserGameList(uid)
          .then((remote) => {
            const filtered = remote.filter(
              (e) => e.id !== localId && !(shareId && e.shareId === shareId)
            );
            return setUserGameList(uid, dedupeByShareId(filtered));
          })
          .catch(() => {});
      }
      onListChange();
    },
    [onListChange]
  );

  const subscribeEntry = useCallback(
    (e: GameListEntry) => {
      if (!e.shareId) return;
      const shareId = e.shareId;
      const unsub = subscribeSharedGame(
        shareId,
        (data) => {
          const local = loadGame(e.id);
          const merged = mergeGameData({ ...data, shareId }, { ...local, shareId }, currentAuthUidRef.current);
          saveGame(e.id, { ...merged, shareId });
          onListChange();
        },
        undefined,
        () => dropGameFromMyList(e.id, shareId)
      );
      if (unsub) unsubSharedRef.current.push(unsub);
    },
    [dropGameFromMyList, onListChange]
  );

  /** 서버 목록을 기준으로 두되, 아직 목차에 안 오른 살아 있는 경기는 유지하고 원본이 없는 유령만 제거. */
  const applyResolvedList = useCallback(
    (resolved: GameListEntry[]) => {
      const gen = applyGenerationRef.current;
      const localIdsBefore = loadGameList();
      (async () => {
        const byShare = new Map<string, GameListEntry>();
        const noShare: GameListEntry[] = [];
        for (const e of resolved) {
          if (e.shareId) byShare.set(e.shareId, e);
          else noShare.push(e);
        }
        for (const id of localIdsBefore) {
          const shareId = loadGame(id)?.shareId;
          if (!shareId || byShare.has(shareId)) continue;
          const stillThere = await getSharedGame(shareId);
          if (applyGenerationRef.current !== gen) return;
          if (stillThere) {
            byShare.set(shareId, { id, shareId });
            continue;
          }
          const local = loadGame(id);
          const uid = currentAuthUidRef.current;
          const owned = Boolean(uid && local.createdByUid && local.createdByUid === uid);
          const hasLocalData = (local.members?.length ?? 0) > 0 || (local.matches?.length ?? 0) > 0;
          if (owned && hasLocalData) {
            const written = await setSharedGame(shareId, { ...local, shareId });
            if (applyGenerationRef.current !== gen) return;
            if (written.ok) byShare.set(shareId, { id, shareId });
          }
        }
        const merged = [...noShare, ...byShare.values()];
        const seenLocal = new Set<string>();
        const toSubscribe: GameListEntry[] = [];
        const listIds: string[] = [];
        for (const e of merged) {
          if (seenLocal.has(e.id)) continue;
          seenLocal.add(e.id);
          listIds.push(e.id);
          toSubscribe.push(e);
        }
        const keep = new Set(listIds);
        for (const id of loadGameList()) {
          if (!keep.has(id)) removeGameFromList(id);
        }
        saveGameList(listIds);
        onListChange();
        unsubSharedRef.current.forEach((u) => u());
        unsubSharedRef.current = [];
        toSubscribe.forEach((e) => subscribeEntry(e));
      })().catch(() => {});
    },
    [onListChange, subscribeEntry]
  );

  /** 서버 목록 적용. forUid와 현재 로그인 UID가 같을 때만 적용 (계정 전환 후 이전 구독 콜백이 덮어쓰는 것 방지) */
  const applyServerList = useCallback(
    (entries: GameListEntry[], forUid: string | null) => {
      const gen = applyGenerationRef.current;
      resolveToLocalEntries(entries)
        .then((resolved) => {
          if (currentAuthUidRef.current !== forUid) return;
          if (applyGenerationRef.current !== gen) return;
          applyResolvedList(resolved);
        })
        .catch(() => {});
    },
    [applyResolvedList]
  );

  /** 탭 포커스 시: 현재 로컬 목록의 공유 경기 구독만 다시 연결 */
  const ensureSubscriptionsForCurrentList = useCallback(() => {
    if (!isSyncAvailable()) return;
    const ids = loadGameList();
    const entries: GameListEntry[] = ids
      .map((id) => ({ id, shareId: loadGame(id)?.shareId ?? null }))
      .filter((e): e is GameListEntry & { shareId: string } => !!e.shareId);
    unsubSharedRef.current.forEach((u) => u());
    unsubSharedRef.current = [];
    entries.forEach((e) => subscribeEntry(e));
  }, [subscribeEntry]);

  useEffect(() => {
    if (!authUid || typeof window === "undefined") return;

    let cancelled = false;

    ensureFirebase().then(() => {
      if (cancelled || !isSyncAvailable()) return;

      // UID가 바뀐 경우에만 로컬 비움 (다른 계정 목록 제거). 같은 UID면 비우지 않아 추가한 경기가 바로 화면에 남음
      const uidChanged = Boolean(prevAuthUidRef.current && prevAuthUidRef.current !== authUid);
      prevAuthUidRef.current = authUid;
      if (uidChanged) {
        saveGameList([]);
        onListChange();
      }

      // 1) 만든 사람(createdByUid) 기준 포함한 목록 로드 후 적용
      getGameListForUid(authUid).then((entries) => applyServerList(entries, authUid)).catch(() => {});

      // 2) "내가 만든 공유 경기" 중 목록에 없는 것만 Firebase에 추가 → 구독으로 반영
      getSharedGameIdsByUid(authUid)
        .then((shareIds) => {
          getUserGameList(authUid).then((remote) => {
            const existing = new Set(
              dedupeByShareId(remote).map((e) => e.shareId).filter((s): s is string => !!s)
            );
            const toAdd = shareIds.filter((s) => !existing.has(s));
            if (toAdd.length === 0) return;
            Promise.all(
              toAdd.map((shareId) =>
                getSharedGame(shareId).then((data) => (data ? { shareId, data } : null))
              )
            ).then((results) => {
              const newEntries: GameListEntry[] = [];
              results.forEach((r) => {
                if (!r) return;
                const newId = createGameId();
                saveGame(newId, { ...r.data, shareId: r.shareId });
                newEntries.push({ id: newId, shareId: r.shareId });
              });
              if (newEntries.length > 0) mergeUserGameList(authUid, newEntries).catch(() => {});
            });
          });
        })
        .catch(() => {});

      // 구독: Firebase 초기화 후에만 subscribeUserGameList 호출 (getDb()가 null이면 구독 누락 방지)
      unsubListRef.current = subscribeUserGameList(
        authUid,
        (entries) => {
          getSharedGameIdsByUid(authUid)
            .then((createdIds) => {
              const mine: GameListEntry[] = [...entries];
              const existingShareIds = new Set(
                mine.map((e) => e.shareId).filter((s): s is string => typeof s === "string" && s.length > 0)
              );
              for (const shareId of createdIds) {
                if (!existingShareIds.has(shareId)) {
                  mine.push({ id: shareId, shareId });
                  existingShareIds.add(shareId);
                }
              }
              applyServerList(dedupeByShareId(mine), authUid);
            })
            .catch(() => applyServerList(entries, authUid));
        },
        () => {}
      );
    });

    const onFocus = () => ensureSubscriptionsForCurrentList();
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onFocus);
    }

    return () => {
      cancelled = true;
      unsubListRef.current?.();
      unsubListRef.current = null;
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onFocus);
      }
      unsubSharedRef.current.forEach((u) => u());
      unsubSharedRef.current = [];
    };
  }, [authUid, applyServerList, ensureSubscriptionsForCurrentList]);

  /** 경기 추가/삭제 시 현재 UID의 Firebase 목록만 갱신. (로컬 전체 merge 없음 → UID 기준 단일 소스 유지) */
  const syncGameListToFirebase = useCallback(
    (opts?: { added?: string; removed?: string; removedShareId?: string }) => {
      if (!authUid || !isSyncAvailable()) return;
      if (opts?.removed != null) {
        const removedId = opts.removed;
        const removedShareId = opts.removedShareId;
        getUserGameList(authUid).then((remote) => {
          const filtered = remote.filter(
            (e) => e.id !== removedId && !(removedShareId && e.shareId === removedShareId)
          );
          setUserGameList(authUid, dedupeByShareId(filtered)).catch(() => {});
        }).catch(() => {});
        return;
      }
      if (opts?.added != null) {
        const addedId: string = opts.added;
        const toAdd: GameListEntry = { id: addedId, shareId: loadGame(addedId).shareId ?? null };
        mergeUserGameList(authUid, [toAdd]).catch(() => {});
      }
    },
    [authUid]
  );

  const refreshListFromRemote = useCallback(() => {
    if (!authUid || !isSyncAvailable()) {
      onListChange();
      return;
    }
    getGameListForUid(authUid)
      .then((entries) => applyServerList(entries, authUid))
      .catch(() => onListChange());
  }, [authUid, onListChange, applyServerList]);

  const bumpApplyGeneration = useCallback(() => {
    applyGenerationRef.current += 1;
  }, []);

  const refreshListDisplay = useCallback(() => {
    onListChange();
  }, [onListChange]);

  return { syncGameListToFirebase, refreshListFromRemote, bumpApplyGeneration, refreshListDisplay };
}
