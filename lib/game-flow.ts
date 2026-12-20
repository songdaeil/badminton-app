import type { GameData } from "@/lib/game-storage";
import { GAME_MODES } from "@/lib/game-logic";
import {
  gameHasRecordedScore,
  isRankingConfirmed,
  remainingMatchCount,
  rosterOutOfSyncWithDraw,
} from "@/lib/match-stats";

export type GameStage = "사람 모으는 중" | "대진 있음" | "점수 적는 중" | "대진 다시 필요" | "끝";
export type GameDetailStep = "people" | "score" | "result";

const STAGE_ORDER: Record<GameStage, number> = {
  "대진 다시 필요": 0,
  "점수 적는 중": 1,
  "대진 있음": 2,
  "사람 모으는 중": 3,
  끝: 4,
};

export function gameStage(data: Pick<GameData, "members" | "matches">): GameStage {
  const matches = data.matches ?? [];
  const members = data.members ?? [];
  if (matches.length === 0) return "사람 모으는 중";
  if (rosterOutOfSyncWithDraw(members, matches)) return "대진 다시 필요";
  if (isRankingConfirmed(members, matches)) return "끝";
  if (!gameHasRecordedScore(matches)) return "대진 있음";
  return "점수 적는 중";
}

export function formatGameWhen(data: Pick<GameData, "gameSettings">): string {
  const date = data.gameSettings?.date?.trim();
  const time = data.gameSettings?.time?.trim();
  const loc = data.gameSettings?.location?.trim();
  const parts: string[] = [];
  if (date) {
    const [, month, day] = date.split("-");
    if (month && day) parts.push(`${parseInt(month, 10)}월 ${parseInt(day, 10)}일`);
    else parts.push(date);
  }
  if (time) parts.push(time);
  if (loc) parts.push(loc);
  return parts.length > 0 ? parts.join(" · ") : "날짜 미정";
}

export function gameListTitle(data: Pick<GameData, "gameName" | "gameMode" | "gameSettings">): string {
  const custom = typeof data.gameName === "string" ? data.gameName.trim().replace(/_/g, " ") : "";
  if (custom) return custom;
  const mode = GAME_MODES.find((m) => m.id === data.gameMode)?.label ?? data.gameMode ?? "경기";
  const when = formatGameWhen(data);
  return when !== "날짜 미정" ? when : mode;
}

export function gameListMeta(data: Pick<GameData, "members" | "matches">): string {
  const stage = gameStage(data);
  const count = `${(data.members ?? []).length}명`;
  if (stage === "사람 모으는 중" || stage === "끝") return count;
  return `${count} · 남은 경기 ${remainingMatchCount(data.matches)}`;
}

export function pickCurrentActionGameId(
  ids: string[],
  load: (id: string) => GameData
): string | null {
  const ranked = ids
    .map((id) => {
      const data = load(id);
      return { id, data, stage: gameStage(data) };
    })
    .filter((item) => item.stage !== "끝")
    .sort((a, b) => {
      const stageDiff = STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage];
      if (stageDiff !== 0) return stageDiff;
      return (b.data.createdAt ?? "").localeCompare(a.data.createdAt ?? "");
    });
  return ranked[0]?.id ?? null;
}

export function sortGameIdsForList(ids: string[], load: (id: string) => GameData): string[] {
  return [...ids].sort((a, b) => {
    const dataA = load(a);
    const dataB = load(b);
    const stageDiff = STAGE_ORDER[gameStage(dataA)] - STAGE_ORDER[gameStage(dataB)];
    if (stageDiff !== 0) return stageDiff;
    return (dataB.createdAt ?? "").localeCompare(dataA.createdAt ?? "");
  });
}

export function detailStepForGame(data: Pick<GameData, "members" | "matches">): GameDetailStep {
  const matches = data.matches ?? [];
  const members = data.members ?? [];
  if (matches.length === 0) return "people";
  if (rosterOutOfSyncWithDraw(members, matches)) return "people";
  if (isRankingConfirmed(members, matches)) return "result";
  return "score";
}
