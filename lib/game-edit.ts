import type { Match, Member, SavedRecord } from "@/app/types";
import { DEFAULT_GAME_SETTINGS, type GameData, type GameSettings } from "./game-storage";
import { GAME_MODES } from "./game-logic";
import {
  gameHasRecordedScore, isFinishedScore, isRankingConfirmed, matchPlayersOnRoster,
  isValidScoreLimit, matchScoreSaveError, recomputeMemberStatsFromMatches, rosterOutOfSyncWithDraw,
} from "./match-stats";

export type GameEdit =
  | { kind: "join"; member: Member; claimId?: string }
  | { kind: "add"; people: Member[] }
  | { kind: "remove"; memberId: string }
  | { kind: "draw"; basedOn: string; matches: Match[] }
  | { kind: "score"; matchId: string; expected: string; score1: number; score2: number; record: SavedRecord }
  | { kind: "play"; matchId: string; playing: boolean; at: string }
  | { kind: "settings"; fields?: Partial<GameSettings>; name?: string; slots?: number; open?: boolean };

export type PendingEdit = { id: string; edit: GameEdit };

export function scoreVersion(m: Match) {
  return m.scoreVersion ?? JSON.stringify([m.savedAt, m.score1, m.score2]);
}

export function drawVersion(game: GameData) {
  return JSON.stringify([game.members.map(m => m.id).sort(), game.matches.map(m => [m.id, scoreVersion(m)])]);
}

export function memberLimit(game: GameData) {
  const max = GAME_MODES.find(mode => mode.id === game.gameMode)?.maxPlayers ?? 12;
  return game.startMethod === "signup" ? Math.min(max, game.signupSlots ?? max) : max;
}

export const nameKey = (name: string) => name.trim().replace(/\s+/g, "");

const players = (match: Match) => [...match.team1.players, ...match.team2.players];

export type EditResult = { game: GameData; error?: string };

// 하나의 동작을 현재 문서에 적용한다. 로컬 미리보기와 서버 트랜잭션이 같은 검사를 실행한다.
export function applyGameEdit(game: GameData, { id, edit }: PendingEdit, uid: string): EditResult {
  const reject = (error: string) => ({ game, error });
  const owner = game.createdByUid === uid;
  const linked = game.members.find(m => m.linkedUid === uid);
  const manager = owner || Boolean(linked);
  const max = memberLimit(game);
  let { members, matches } = game;
  let playing = game.playingMatchIds ?? [];
  let playingUpdatedAt = game.playingUpdatedAt;

  if (!manager && edit.kind !== "join") return reject("명단에 연결된 사람만 변경할 수 있습니다.");
  switch (edit.kind) {
    case "join": {
      if (linked) return { game };
      if (gameHasRecordedScore(matches)) return reject("점수 기록이 시작되어 보기만 가능합니다.");
      if (game.startMethod === "signup" && !game.signupOpen) return reject("참가 신청이 마감되었습니다.");
      const self = { ...edit.member, linkedUid: uid };
      const existing = members.find(m => nameKey(m.name) === nameKey(self.name));
      if (edit.claimId) {
        if (!existing || existing.linkedUid || existing.id !== edit.claimId) return reject("해당 자리가 변경되었습니다. 명단을 확인해 주세요.");
        members = members.map(m => m.id === edit.claimId ? { ...m, linkedUid: uid, gender: self.gender } : m);
        const updateTeam = (team: Match["team1"]) => ({
          ...team,
          players: team.players.map(p => members.find(m => m.id === p.id) ?? p) as typeof team.players,
        });
        matches = matches.map(m => ({ ...m, team1: updateTeam(m.team1), team2: updateTeam(m.team2) }));
      } else {
        if (existing) return reject("같은 이름이 있습니다. 명단에서 본인 자리를 확인해 주세요.");
        if (members.length >= max) return reject("마지막 자리가 찼습니다. 경기는 볼 수 있습니다.");
        members = [...members, self];
      }
      break;
    }
    case "add": {
      const added = edit.people.filter(p => !members.some(m => m.id === p.id));
      if (!added.length) return { game };
      if (members.length + added.length > max) return reject(`참가 정원은 ${max}명입니다.`);
      const names = [...members, ...added].map(m => nameKey(m.name));
      if (new Set(names).size < names.length) return reject("명단에 같은 이름이 있습니다. 구분할 이름을 입력하세요.");
      members = [...members, ...added];
      break;
    }
    case "remove": {
      if (!members.some(m => m.id === edit.memberId)) return { game };
      members = members.filter(m => m.id !== edit.memberId);
      break;
    }
    case "draw": {
      if (drawVersion(game) !== edit.basedOn) {
        if (matches.map(m => m.id).join() === edit.matches.map(m => m.id).join()) return { game };
        return reject("명단이나 대진이 변경되었습니다. 확인 후 다시 만들어 주세요.");
      }
      const saved = matches.filter(isFinishedScore);
      matches = [...saved, ...edit.matches.filter(m => !isFinishedScore(m))];
      if (members.length < 4 || members.length > max || !matches.length || rosterOutOfSyncWithDraw(members, matches)) {
        return reject("현재 명단으로 대진을 다시 확인해 주세요.");
      }
      playing = [];
      break;
    }
    case "score": {
      const match = matches.find(m => m.id === edit.matchId);
      if (!match) return reject("대진이 변경되어 이 점수를 저장할 수 없습니다.");
      if (match.scoreVersion === id) return { game };
      if (scoreVersion(match) !== edit.expected) {
        return reject("다른 사람이 먼저 저장했습니다. 최신 점수를 확인하고 다시 고쳐 주세요.");
      }
      if (!matchPlayersOnRoster(match, members) || rosterOutOfSyncWithDraw(members, matches)) {
        return reject("명단이 바뀌었습니다. 먼저 대진을 다시 만들어 주세요.");
      }
      const error = matchScoreSaveError(edit.score1, edit.score2, game.gameSettings?.scoreLimit ?? DEFAULT_GAME_SETTINGS.scoreLimit);
      if (error) return reject(error);
      matches = matches.map(m => m.id === match.id ? {
        ...m, score1: edit.score1, score2: edit.score2, scoreVersion: id,
        savedAt: edit.record.at, savedBy: linked?.id ?? null,
        savedHistory: [...(m.savedHistory ?? []), edit.record],
      } : m);
      playing = playing.filter(mid => mid !== edit.matchId);
      break;
    }
    case "play": {
      const match = matches.find(m => m.id === edit.matchId);
      if (!match || isFinishedScore(match) || rosterOutOfSyncWithDraw(members, matches)) return reject("현재 대진을 확인해 주세요.");
      const ids = new Set(players(match).map(p => p.id));
      playing = playing.filter(mid => mid !== match.id && (!edit.playing ||
        !matches.some(m => m.id === mid && players(m).some(p => ids.has(p.id)))));
      if (edit.playing) playing.push(match.id);
      playingUpdatedAt = edit.at;
      break;
    }
    case "settings": {
      if (!owner) return reject("경기 설정은 만든이만 바꿀 수 있습니다.");
      const settings = game.gameSettings ?? DEFAULT_GAME_SETTINGS;
      const limit = edit.fields?.scoreLimit;
      if (limit !== undefined) {
        if (!isValidScoreLimit(limit)) return reject("한 경기 점수는 1~99 사이의 정수로 입력하세요.");
        if (gameHasRecordedScore(matches) && limit !== settings.scoreLimit) {
          return reject("첫 점수가 저장되어 한 경기 점수를 바꿀 수 없습니다.");
        }
      }
      if (edit.slots != null && (edit.slots < Math.max(4, members.length) || edit.slots > 12)) {
        return reject("현재 인원과 정원을 확인해 주세요.");
      }
      if (edit.open && isRankingConfirmed(members, matches)) return reject("종료한 경기는 신청을 받지 않습니다.");
      return { game: {
        ...game, gameName: edit.name ?? game.gameName,
        gameSettings: { ...settings, ...edit.fields },
        signupSlots: edit.slots ?? game.signupSlots, signupOpen: edit.open ?? game.signupOpen,
      } };
    }
  }
  const validPlaying = playing.filter(mid => matches.some(m => m.id === mid && matchPlayersOnRoster(m, members) && !isFinishedScore(m)));
  return { game: {
    ...game, members: recomputeMemberStatsFromMatches(members, matches), matches,
    playingMatchIds: validPlaying, playingUpdatedAt,
  } };
}
