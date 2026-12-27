import type { GameMode, Member, Match } from "@/app/types";
import { isFinishedScore } from "@/lib/match-stats";

// ---------------------------------------------------------------------------
// 경기 방식 설정 (경기 방식 탭·경기 생성 공통)
// ---------------------------------------------------------------------------

/** 경기 방식 목록. 선택한 방식이 경기 설정(한 경기당 몇 점 등)에 반영됨 */
export const GAME_MODES: GameMode[] = [
  {
    id: "individual",
    label: "다인 순환전",
    categoryId: "doubles",
    minPlayers: 4,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "수준 차이가 작을 때",
    ready: true,
  },
  {
    id: "individual_b",
    label: "개인전b",
    categoryId: "doubles",
    minPlayers: 4,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "이전 방식",
    ready: false,
  },
  {
    id: "fixed_pair",
    label: "고정 파트너 순환전",
    categoryId: "doubles",
    minPlayers: 6,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "고정 파트너일 때",
    ready: false,
  },
  {
    id: "ab_match",
    label: "A+B 매칭전",
    categoryId: "doubles",
    minPlayers: 8,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "강한 사람이 약한 사람을 이끌 때",
    ready: false,
  },
  {
    id: "fixed_challenge",
    label: "고정 파트너 도전전",
    categoryId: "doubles",
    minPlayers: 6,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "팀을 짜서 도전할 때",
    ready: false,
  },
  {
    id: "match_challenge",
    label: "매칭 도전전",
    categoryId: "doubles",
    minPlayers: 6,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "파트너를 맞춰 도전할 때",
    ready: false,
  },
  {
    id: "knockout",
    label: "단판 토너먼트",
    categoryId: "doubles",
    minPlayers: 8,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "준비 중",
    ready: false,
  },
  {
    id: "singles_rr",
    label: "단식 리그",
    categoryId: "singles",
    minPlayers: 4,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "서로 돌아가며 단식",
    ready: false,
  },
  {
    id: "singles_challenge",
    label: "단식 도전",
    categoryId: "singles",
    minPlayers: 3,
    maxPlayers: 11,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "이긴 사람이 남는 단식",
    ready: false,
  },
  {
    id: "singles_knockout",
    label: "단식 토너먼트",
    categoryId: "singles",
    minPlayers: 4,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "준비 중",
    ready: false,
  },
  {
    id: "team_position",
    label: "단체 자리 맞대결",
    categoryId: "team",
    minPlayers: 6,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "자리별로 맞붙는 단체전",
    ready: false,
  },
  {
    id: "team_rotate",
    label: "단체 돌아가며",
    categoryId: "team",
    minPlayers: 6,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "팀 인원이 돌아가며 경기",
    ready: false,
  },
  {
    id: "team_fixed",
    label: "단체 고정 파트너",
    categoryId: "team",
    minPlayers: 12,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "팀 고정 복식",
    ready: false,
  },
  {
    id: "team_classic",
    label: "일반 단체전",
    categoryId: "team",
    minPlayers: 12,
    maxPlayers: 12,
    defaultScoreLimit: 21,
    scoreLimitOptions: [15, 21, 30],
    summary: "팀끼리 여러 경기",
    ready: false,
  },
];

export const FORMAT_CATALOG = GAME_MODES.filter((m) => m.id !== "individual_b");

/** 인원수별 목표 총 경기 수 (인당 경기 수 동일·공정) */
export const TARGET_TOTAL_GAMES_TABLE: Record<number, number> = {
  4: 3,
  5: 5,
  6: 9,
  7: 14,
  8: 14,
  9: 18,
  10: 20,
  11: 33,
  12: 33,
};

/** 개인전 목표 총 경기 수. 테이블 값 사용 → 경기 생성 결과와 항상 일치. */
export function getTargetTotalGames(n: number): number {
  if (n < 4 || n > 12) return 0;
  return TARGET_TOTAL_GAMES_TABLE[n] ?? 0;
}

// ---------------------------------------------------------------------------
// 대진표 생성 로직 (라운드로빈, 인당 경기 수 동일)
// ---------------------------------------------------------------------------

function createId(): string {
  return Math.random().toString(36).slice(2, 11);
}

function pairKey(i: number, j: number): string {
  return i < j ? `${i},${j}` : `${j},${i}`;
}

/**
 * 개인전 대진 생성: 테이블의 총 경기 수 정확히 맞춤. 인당 경기 수 동일(공정).
 * 파트너·상대팀 돌아가며 배치하며 중복 최소화(그리디).
 */
export function buildRoundRobinMatches(members: Member[], targetTotal: number): Match[] {
  const n = members.length;
  if (n < 4 || targetTotal <= 0) return [];
  const perPlayer = (targetTotal * 4) / n;
  if (perPlayer !== Math.floor(perPlayer)) return [];

  const appearances = new Array<number>(n).fill(0);
  const partnerCount = new Map<string, number>();
  const opponentCount = new Map<string, number>();
  const selected: { pair1: [number, number]; pair2: [number, number] }[] = [];

  const getPartner = (a: number, b: number) => partnerCount.get(pairKey(a, b)) ?? 0;
  const getOpponent = (a: number, b: number) => opponentCount.get(pairKey(a, b)) ?? 0;

  for (let step = 0; step < targetTotal; step++) {
    let best: { a: number; b: number; c: number; d: number } | null = null;
    let bestScore = Infinity;

    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        if (appearances[a] >= perPlayer || appearances[b] >= perPlayer) continue;
        for (let c = 0; c < n; c++) {
          if (c === a || c === b) continue;
          for (let d = c + 1; d < n; d++) {
            if (d === a || d === b) continue;
            if (appearances[c] >= perPlayer || appearances[d] >= perPlayer) continue;
            const partnerScore = getPartner(a, b) + getPartner(c, d);
            const oppScore =
              getOpponent(a, c) + getOpponent(a, d) + getOpponent(b, c) + getOpponent(b, d);
            const after = [...appearances];
            after[a]++;
            after[b]++;
            after[c]++;
            after[d]++;
            const range = Math.max(...after) - Math.min(...after);
            const score = partnerScore * 2 + oppScore + range * 100;
            if (score < bestScore) {
              bestScore = score;
              best = { a, b, c, d };
            }
          }
        }
      }
    }

    if (!best) break;
    const { a, b, c, d } = best;
    selected.push({ pair1: [a, b], pair2: [c, d] });
    appearances[a]++;
    appearances[b]++;
    appearances[c]++;
    appearances[d]++;
    partnerCount.set(pairKey(a, b), getPartner(a, b) + 1);
    partnerCount.set(pairKey(c, d), getPartner(c, d) + 1);
    for (const x of [a, b]) {
      for (const y of [c, d]) opponentCount.set(pairKey(x, y), getOpponent(x, y) + 1);
    }
  }

  return selected.map(({ pair1: [a, b], pair2: [c, d] }) => ({
    id: createId(),
    team1: { id: createId(), players: [members[a], members[b]] },
    team2: { id: createId(), players: [members[c], members[d]] },
    score1: null,
    score2: null,
    savedAt: null,
    savedBy: null,
    savedHistory: [],
  }));
}

// 같은 네 명이라도 파트너 조합이 달라지면 서로 다른 경기다.
function matchKey(match: Match): string {
  return JSON.stringify([match.team1, match.team2]
    .map(team => team.players.map(p => p.id).sort())
    .sort((a,b) => a[0].localeCompare(b[0])));
}

/** 경기 방식에 따른 경기 생성 단일 진입점. 경기 목록 "경기 생성" 시 이 함수만 사용. */
export function generateMatchesByGameMode(gameModeId: string, members: Member[]): Match[] {
  if (gameModeId === "individual" || gameModeId === "individual_b") {
    const target = getTargetTotalGames(members.length);
    return buildRoundRobinMatches(members, target);
  }
  return [];
}

/** 점수가 있는 경기는 그대로 두고, 지금 명단으로 아직 안 친 경기만 다시 만든다. */
export function rebuildDrawKeepingScores(gameModeId: string, members: Member[], matches: Match[]): Match[] {
  const kept = matches.filter(isFinishedScore);
  if (kept.length === 0) return generateMatchesByGameMode(gameModeId, members);
  const current = new Set(members.map(m => m.id));
  const completed = kept.filter(m => [...m.team1.players, ...m.team2.players].every(p => current.has(p.id)));
  const used = new Set(completed.map(matchKey));
  const fresh = generateMatchesByGameMode(gameModeId, members);
  const remaining = Math.max(0, fresh.length - completed.length);
  const unplayed = fresh.filter(m => !used.has(matchKey(m)));
  // 교체 전 경기의 이력은 유지하고, 현재 인원의 출전 횟수를 우선 맞춘다.
  const counts = new Map(members.map(m => [m.id, 0]));
  const players = (m: Match) => [...m.team1.players, ...m.team2.players];
  const count = (m: Match) => players(m).forEach(p => counts.set(p.id, (counts.get(p.id) ?? 0) + 1));
  completed.forEach(count);
  const next: Match[] = [];
  while (unplayed.length && next.length < remaining) {
    const weight = (m: Match) => players(m).reduce((sum, p) => sum + (counts.get(p.id) ?? 0), 0);
    const best = unplayed.reduce((a, b) => weight(a) <= weight(b) ? a : b);
    unplayed.splice(unplayed.indexOf(best), 1);
    count(best);
    next.push(best);
  }
  return [...kept, ...next];
}
