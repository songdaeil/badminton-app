import type { GameData } from "@/lib/game-storage";
import type { Match, Member } from "@/app/types";
import { GAME_MODES } from "@/lib/game-logic";
import { isFinishedScore } from "@/lib/match-stats";

export type ModeWinRecord = {
  modeId: string;
  label: string;
  wins: number;
  losses: number;
  games: number;
  winRate: number;
};

function playerIsMe(player: Member | undefined, uid: string, memberId: string): boolean {
  if (!player) return false;
  if (player.linkedUid && player.linkedUid === uid) return true;
  return player.id === memberId;
}

function mySide(match: Match, uid: string, memberId: string): 1 | 2 | null {
  if (match.team1.players.some((player) => playerIsMe(player, uid, memberId))) return 1;
  if (match.team2.players.some((player) => playerIsMe(player, uid, memberId))) return 2;
  return null;
}

/** 전화번호로 연동된 내 칸만 보고, 끝난 경기의 방식별 승패를 센다. */
export function myWinRecordsByMode(games: GameData[], uid: string | null | undefined): ModeWinRecord[] {
  if (!uid) return [];
  const totals = new Map<string, { wins: number; losses: number }>();
  const seenShare = new Set<string>();

  for (const data of games) {
    if (data.shareId) {
      if (seenShare.has(data.shareId)) continue;
      seenShare.add(data.shareId);
    }
    const me = (data.members ?? []).find((member) => member.linkedUid === uid);
    if (!me) continue;
    const modeId = data.gameMode || "individual";
    for (const match of data.matches ?? []) {
      if (!isFinishedScore(match) || match.score1 == null || match.score2 == null) continue;
      const side = mySide(match, uid, me.id);
      if (!side) continue;
      const won = side === 1 ? match.score1 > match.score2 : match.score2 > match.score1;
      const row = totals.get(modeId) ?? { wins: 0, losses: 0 };
      if (won) row.wins += 1;
      else row.losses += 1;
      totals.set(modeId, row);
    }
  }

  const order = new Map(GAME_MODES.map((mode, index) => [mode.id, index]));
  return [...totals.entries()]
    .map(([modeId, row]) => {
      const games = row.wins + row.losses;
      return {
        modeId,
        label: GAME_MODES.find((mode) => mode.id === modeId)?.label ?? modeId,
        wins: row.wins,
        losses: row.losses,
        games,
        winRate: games === 0 ? 0 : Math.round((row.wins / games) * 100),
      };
    })
    .sort((a, b) => (order.get(a.modeId) ?? 99) - (order.get(b.modeId) ?? 99));
}
