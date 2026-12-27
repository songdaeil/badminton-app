"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { gameAccount, loadGame, loadGameList, saveGameList, type GameData } from "@/lib/game-storage";
import { forgetGame, GAME_CHANGE, hasPending, receiveGame, retryPending } from "@/lib/game-pending";
import { getGameListForUid, getSharedGame, subscribeSharedGame, subscribeUserGameList } from "@/lib/sync";

type Change = { id: string; message?: string; deleted?: boolean };

export function useGameListSync(uid: string | null, onChange: (change: Change) => void) {
  const [readyUid, setReadyUid] = useState<string | null>(null);
  const refreshRef = useRef<() => void>(() => {});
  const trackRef = useRef<(game: GameData) => void>(() => {});

  useEffect(() => {
    if (!uid || gameAccount() !== uid) return;
    let stopped = false;
    let generation = 0;
    const subscriptions = new Map<string, () => void>();
    const current = () => !stopped && uid === gameAccount();
    const changed = (e: Event) => {
      if (current()) onChange((e as CustomEvent<Change>).detail);
    };
    window.addEventListener(GAME_CHANGE, changed);
    const subscribe = (id: string) => {
      if (subscriptions.has(id)) return;
      const unsub = subscribeSharedGame(id, data => {
        if (!current() || !loadGameList().includes(id)) return;
        receiveGame(id, data);
        onChange({ id });
      }, () => {
        if (current()) onChange({ id, message: "실시간 연결을 확인해 주세요." });
      }, () => {
        if (!current()) return;
        subscriptions.get(id)?.();
        subscriptions.delete(id);
        forgetGame(id);
      });
      if (unsub) subscriptions.set(id, unsub);
    };

    // 공유 ID를 이 계정의 로컬 ID로 사용한다. 원격 문서가 없으면 복원하지 않는다.
    const refresh = async () => {
      const request = ++generation;
      try {
        const entries = await getGameListForUid(uid);
        if (!current() || request !== generation) return;
        const ids = new Set(entries.flatMap(e => e.shareId ? [e.shareId] : []));
        const added = [...ids].filter(id => !loadGame(id).shareId);
        const loaded = await Promise.all(added.map(id => getSharedGame(id)));
        if (!current() || request !== generation) return;
        loaded.forEach((data, i) => {
          if (data) receiveGame(added[i], data);
          else ids.delete(added[i]);
        });
        for (const id of loadGameList()) {
          if (ids.has(id)) continue;
          if (hasPending(id)) {
            ids.add(id);
            continue;
          }
          subscriptions.get(id)?.();
          subscriptions.delete(id);
          forgetGame(id);
        }
        saveGameList([...ids]);
        ids.forEach(subscribe);
        retryPending(uid);
      } catch {
        if (current()) onChange({ id: "", message: "목록을 불러오지 못해 기기에 저장된 경기를 표시합니다." });
      } finally {
        if (current() && request === generation) {
          setReadyUid(uid);
          onChange({ id: "" });
        }
      }
    };

    trackRef.current = game => {
      const id = game.shareId;
      if (!id || !current()) return;
      generation++;
      receiveGame(id, game);
      saveGameList([...new Set([...loadGameList(), id])]);
      subscribe(id);
      setReadyUid(uid);
      onChange({ id });
    };
    refreshRef.current = refresh;
    const resume = () => {
      if (!current()) return;
      retryPending(uid);
      void refresh();
    };
    loadGameList().forEach(subscribe);
    retryPending(uid);
    void refresh();
    const unsubList = subscribeUserGameList(uid, () => void refresh());
    const retry = window.setInterval(() => retryPending(uid), 12000);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    return () => {
      stopped = true;
      window.clearInterval(retry);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener(GAME_CHANGE, changed);
      unsubList?.();
      subscriptions.forEach(unsubscribe => unsubscribe());
    };
  }, [uid, onChange]);

  const refreshListFromRemote = useCallback(() => refreshRef.current(), []);
  const trackGame = useCallback((game: GameData) => trackRef.current(game), []);
  return { refreshListFromRemote, trackGame, listReady: Boolean(uid && readyUid === uid) };
}
