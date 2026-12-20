import type { Member, Match } from "@/app/types";

/** 실제로 기록된 점수. 빈칸·0-0은 경기가 시작되지 않은 것으로 본다. */
export function isRecordedScore(m: Pick<Match, "score1" | "score2">): boolean {
  return m.score1 != null && m.score2 != null && (m.score1 !== 0 || m.score2 !== 0);
}

/** 양쪽 점수가 같으면 동점. 0-0은 아직 시작하지 않은 경기다. */
export function isTieScore(m: Pick<Match, "score1" | "score2">): boolean {
  return m.score1 != null && m.score2 != null && m.score1 === m.score2 && m.score1 !== 0;
}

/** 승패가 난 점수만 끝난 경기로 본다. 동점은 끝난 경기가 아니다. */
export function isFinishedScore(m: Pick<Match, "score1" | "score2">): boolean {
  return isRecordedScore(m) && !isTieScore(m);
}

/** 한 경기 목표 점수. 21점이면 듀스까지 30점까지 받는다. */
export function maxEnterableScore(scoreLimit: number): number {
  const limit = Math.max(1, scoreLimit || 21);
  if (limit >= 30) return limit;
  if (limit >= 21) return 30;
  return limit + 9;
}

/** 저장할 수 없는 점수면 이유를 돌려준다. 저장 가능하면 null. */
export function matchScoreSaveError(s1: number, s2: number, scoreLimit: number): string | null {
  if (s1 === s2) return "동점은 저장하지 않습니다. 이긴 쪽 점수를 더 크게 넣어 주세요.";
  const limit = Math.max(1, scoreLimit || 21);
  const cap = maxEnterableScore(limit);
  if (s1 > cap || s2 > cap) return `${cap}점까지 넣을 수 있습니다.`;
  const hi = Math.max(s1, s2);
  const lo = Math.min(s1, s2);
  if (hi >= limit && hi < cap && hi - lo < 2) return "2점 차이로 끝나야 합니다.";
  return null;
}

/** 동점 점수는 저장 값으로 남기지 않는다. */
export function clearTieScore(match: Match): Match {
  if (!isTieScore(match)) return match;
  return { ...match, score1: null, score2: null, savedAt: null, savedBy: null };
}

export function clearTieScores(matches?: Match[] | null): Match[] {
  return (matches ?? []).map(clearTieScore);
}

/** 이 경기의 네 사람이 지금 명단에 모두 있으면 true. */
export function matchPlayersOnRoster(match: Match, members: Member[]): boolean {
  const ids = new Set(members.map((m) => m.id));
  return [...match.team1.players, ...match.team2.players].every((p) => p?.id && ids.has(p.id));
}

export function remainingMatchCount(matches?: Match[] | null): number {
  return (matches ?? []).filter((m) => !isFinishedScore(m)).length;
}

/** 대진이 있고, 남은 경기가 0이며, 명단과 대진이 같으면 순위가 확정된다. */
export function isRankingConfirmed(members: Member[], matches: Match[]): boolean {
  return matches.length > 0 && remainingMatchCount(matches) === 0 && !rosterOutOfSyncWithDraw(members, matches);
}

export function gameHasRecordedScore(matches?: Match[] | null): boolean {
  return (matches ?? []).some(isFinishedScore);
}

/** 명단과 대진 인원이 다르면 true. 추가·삭제 모두 만든이가 대진을 다시 만들어야 함. */
export function rosterOutOfSyncWithDraw(members: Member[], matches: Match[]): boolean {
  if (matches.length === 0) return false;
  const inDraw = new Set<string>();
  for (const match of matches) {
    for (const p of match.team1.players) if (p?.id) inDraw.add(p.id);
    for (const p of match.team2.players) if (p?.id) inDraw.add(p.id);
  }
  const inRoster = new Set(members.map((m) => m.id));
  if (members.some((m) => !inDraw.has(m.id))) return true;
  for (const id of inDraw) {
    if (!inRoster.has(id)) return true;
  }
  return false;
}

/** 대진에 실제로 들어 있는 사람 수. 목록 인원 표시는 명단이 아니라 이 값을 쓴다. */
export function uniqueDrawPlayerCount(matches?: Match[] | null): number {
  const ids = new Set<string>();
  for (const match of matches ?? []) {
    for (const p of match.team1.players) if (p?.id) ids.add(p.id);
    for (const p of match.team2.players) if (p?.id) ids.add(p.id);
  }
  return ids.size;
}

/** 내 연동 칸만 나의 프로필 멤버로 본다. 공유 문서의 myProfileMemberId(만든이 칸)를 쓰지 않는다. */
export function resolveMyProfileMemberId(
  members: Member[],
  uid: string | null | undefined,
  name?: string
): string | null {
  if (uid) {
    const linked = members.find((m) => m.linkedUid === uid);
    if (linked) return linked.id;
  }
  const trimmed = name?.trim();
  if (!trimmed) return null;
  const byName = members.find((m) => m.name === trimmed && (!m.linkedUid || m.linkedUid === uid));
  return byName?.id ?? null;
}

/** 내 프로필 멤버에만 이름·성별·급수 반영. 저장 시 단일 소스로 사용. */
export function applyMyProfileToMembers(
  members: Member[],
  myProfileMemberId: string | null,
  myInfo: { name?: string; gender?: "M" | "F"; grade?: string; uid?: string | null }
): Member[] {
  if (!myProfileMemberId) return members;
  return members.map((m) => {
    if (m.id !== myProfileMemberId) return m;
    if (m.linkedUid && myInfo.uid && m.linkedUid !== myInfo.uid) return m;
    return { ...m, name: myInfo.name ?? m.name, gender: (myInfo.gender as "M" | "F") ?? m.gender, grade: (myInfo.grade as Member["grade"]) ?? m.grade };
  });
}

/** 저장된 경기(score1/score2 있는 것)만으로 멤버별 승/패/득실차 재계산 → 경기 명단 state 갱신용 */
export function recomputeMemberStatsFromMatches(members: Member[], matches: Match[]): Member[] {
  const stats: Record<string, { wins: number; losses: number; pointDiff: number }> = {};
  for (const m of members) stats[m.id] = { wins: 0, losses: 0, pointDiff: 0 };
  for (const match of matches) {
    if (match.score1 == null || match.score2 == null) continue;
    const s1 = match.score1;
    const s2 = match.score2;
    if (s1 === 0 && s2 === 0) continue;
    if (s1 === s2) continue;
    const diff = Math.abs(s1 - s2);
    const team1Won = s1 > s2;
    for (const p of match.team1.players) {
      if (stats[p.id]) {
        stats[p.id].wins += team1Won ? 1 : 0;
        stats[p.id].losses += team1Won ? 0 : 1;
        stats[p.id].pointDiff += team1Won ? diff : -diff;
      }
    }
    for (const p of match.team2.players) {
      if (stats[p.id]) {
        stats[p.id].wins += team1Won ? 0 : 1;
        stats[p.id].losses += team1Won ? 1 : 0;
        stats[p.id].pointDiff += team1Won ? -diff : diff;
      }
    }
  }
  return members.map((m) => ({
    ...m,
    wins: stats[m.id]?.wins ?? 0,
    losses: stats[m.id]?.losses ?? 0,
    pointDiff: stats[m.id]?.pointDiff ?? 0,
  }));
}

/** 경기 결과 전용: 경기 현황(matches)만으로 참가 멤버와 승/패/득실차 산출 */
export function buildRankingFromMatchesOnly(
  matches: Match[],
  gradeOrder: Record<string, number>
): Member[] {
  const byId = new Map<string, Member>();
  const stats: Record<string, { wins: number; losses: number; pointDiff: number }> = {};
  for (const match of matches) {
    for (const p of match.team1.players) {
      if (!byId.has(p.id)) {
        byId.set(p.id, { ...p, wins: 0, losses: 0, pointDiff: 0 });
        stats[p.id] = { wins: 0, losses: 0, pointDiff: 0 };
      }
    }
    for (const p of match.team2.players) {
      if (!byId.has(p.id)) {
        byId.set(p.id, { ...p, wins: 0, losses: 0, pointDiff: 0 });
        stats[p.id] = { wins: 0, losses: 0, pointDiff: 0 };
      }
    }
  }
  for (const match of matches) {
    if (match.score1 == null || match.score2 == null) continue;
    const s1 = match.score1;
    const s2 = match.score2;
    if (s1 === 0 && s2 === 0) continue;
    if (s1 === s2) continue;
    const diff = Math.abs(s1 - s2);
    const team1Won = s1 > s2;
    for (const p of match.team1.players) {
      if (stats[p.id]) {
        stats[p.id].wins += team1Won ? 1 : 0;
        stats[p.id].losses += team1Won ? 0 : 1;
        stats[p.id].pointDiff += team1Won ? diff : -diff;
      }
    }
    for (const p of match.team2.players) {
      if (stats[p.id]) {
        stats[p.id].wins += team1Won ? 0 : 1;
        stats[p.id].losses += team1Won ? 1 : 0;
        stats[p.id].pointDiff += team1Won ? -diff : diff;
      }
    }
  }
  const list = Array.from(byId.values()).map((m) => ({
    ...m,
    wins: stats[m.id]?.wins ?? 0,
    losses: stats[m.id]?.losses ?? 0,
    pointDiff: stats[m.id]?.pointDiff ?? 0,
  }));
  return list.sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
    return (gradeOrder[a.grade] ?? 0) - (gradeOrder[b.grade] ?? 0);
  });
}
