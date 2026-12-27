// node scripts/test-operations.mjs  —  SDK와 네트워크 없이 실제 경기 모듈을 검사한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const docs = new Map();
let rejectWrite = false;
let failRead = false;
let oldLogin = false;
let authDeleted = false;
let denyAuthDelete = false;
const user = {
  uid: "A",
  getIdTokenResult: async () => ({
    authTime: "2026-01-01T09:00:00Z",
    issuedAtTime: oldLogin ? "2026-01-01T10:00:00Z" : "2026-01-01T09:00:10Z",
  }),
};
const sdk = {
  doc: (_, coll, id) => coll + "/" + id,
  collection: (_, name) => name,
  query: name => name,
  where: () => null,
  serverTimestamp: () => 0,
  getDocs: async name => ({
    docs: [...docs].filter(([key, value]) => key.startsWith(name + "/") && value.createdByUid === user.uid)
      .map(([key]) => ({ id: key.split("/")[1] })),
  }),
  runTransaction: async (_, work) => {
    const writes = [];
    const result = await work({
      get: async key => {
        if (failRead) throw Error("조회 실패");
        return { exists: () => docs.has(key), data: () => structuredClone(docs.get(key)) };
      },
      set: (key, value) => writes.push(() => docs.set(key, value)),
      delete: key => writes.push(() => docs.delete(key)),
    });
    if (rejectWrite) throw Error("저장 실패");
    writes.forEach(write => write());
    return result;
  },
};

const modules = new Map([
  ["firebase/firestore", sdk],
  ["firebase/auth", { deleteUser: async () => {
    if (denyAuthDelete) throw Object.assign(Error("재인증 필요"), { code: "auth/requires-recent-login" });
    authDeleted = true;
  } }],
  ["@/lib/firebase", { ensureFirebase: async () => true, getDb: () => ({}), getAuthInstance: () => ({ currentUser: user }) }],
]);

function load(id) {
  if (id.startsWith("./")) id = "@/lib/" + id.slice(2);
  if (modules.has(id)) return modules.get(id);
  assert.match(id, /^@\/lib\/[a-z-]+$/);
  const source = readFileSync(resolve(root, id.slice(2) + ".ts"), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  modules.set(id, exports);
  new Function("exports", "require", js)(exports, load);
  return exports;
}
const logic = load("@/lib/game-logic");
const stats = load("@/lib/match-stats");
const { applyGameEdit, drawVersion, scoreVersion } = load("@/lib/game-edit");
const { commitGameEdit, leaveGame } = load("@/lib/sync");
const { deleteCurrentAccount } = load("@/lib/account");
const member = name => ({ name, id: name, gender: "M", wins: 0, losses: 0, pointDiff: 0 });
const players = n => Array.from({length: n}, (_,i) => {
  const name = String.fromCharCode(65+i);
  return { ...member(name), linkedUid: i < 2 ? name : undefined };
});
const draw = people => logic.generateMatchesByGameMode("individual", people);
const scored = m => ({ ...m, score1: 21, score2: 17, savedAt: "2026-01-01T08:00:00Z" });
const four = players(4);
const base = { createdByUid: "A", shareId: "g", gameMode: "individual", members: four, matches: [] };
const active = { ...base, matches: draw(four) };
const first = { ...active, matches: [scored(active.matches[0]), ...active.matches.slice(1)] };
const apply = (game, edit, uid = "A") => applyGameEdit(game, { id: "edit", edit }, uid);
const score = (m, id) => ({
  id, edit: { kind: "score", matchId: m.id, expected: scoreVersion(m), score1: 21, score2: 15,
    record: { by: "A", at: "2026-01-01T08:01:00Z" } },
});

test("최초 대진 4~12명, 경기 수, 중복 선수, 개인 출전 수, 순위와 득실차", () => {
  for (const [i, count] of [3,5,9,14,14,18,20,33,33].entries()) {
    const roster = players(4 + i);
    const matches = draw(roster);
    assert.equal(matches.length, count);
    for (const m of matches) assert.equal(new Set([...m.team1.players, ...m.team2.players].map(p=>p.id)).size, 4);
    const done = matches.map(scored);
    const ranking = stats.buildRankingFromMatchesOnly(done);
    assert.equal(new Set(ranking.map(p => p.wins + p.losses)).size, 1);
    assert.equal(ranking.reduce((sum, p) => sum + p.pointDiff, 0), 0);
    assert(stats.isRankingConfirmed(roster, done));
  }
});

test("01, 12, 13 · 오래된 대진 거절, 다른 매치 점수 병합, 동일 매치 충돌 및 재시도", async () => {
  docs.set("sharedGames/g", { createdByUid: "A", gameData: active });
  const stale = { kind: "draw", basedOn: drawVersion(base), matches: draw(four) };
  assert.equal((await commitGameEdit("g", { id: "draw", edit: stale }, "A")).status, "rejected");
  const left = score(active.matches[0], "left");
  const right = score(active.matches[1], "right");
  assert.equal((await commitGameEdit("g", left, "A")).status, "saved");
  assert.equal((await commitGameEdit("g", left, "A")).game.matches[0].savedHistory.length, 1);
  const saved = await commitGameEdit("g", right, "A");
  assert.equal(saved.game.matches.filter(stats.isFinishedScore).length, 2);
  assert.equal(saved.game.matches.length, 3);
  const staleScore = score(active.matches[0], "another");
  staleScore.edit.score1 = 10;
  staleScore.edit.score2 = 21;
  assert.equal((await commitGameEdit("g", staleScore, "A")).status, "rejected");
  assert.equal(docs.get("sharedGames/g").gameData.matches[0].score1, 21);
});

test("04, 07, 09, 10 · 종료 경기, 동시 신청, 신청 마감, 본인 자리 연결", () => {
  const join = { kind: "join", member: member("H") };
  assert(apply(first, join, "H").error);
  const slots = { ...base, startMethod: "signup", signupSlots: 8, signupOpen: true, members: players(7) };
  assert(apply({ ...slots, signupOpen: false }, join, "H").error);
  const full = apply(slots, join, "H").game;
  assert.equal(full.members.length, 8);
  assert(apply(full, { kind: "join", member: member("I") }, "I").error);
  assert(apply(slots, { kind: "settings", open: false }, "B").error);
  const claim = { kind: "join", member: member("C") };
  assert(apply(active, claim, "C").error);
  const result = apply(active, { ...claim, claimId: "C" }, "C").game;
  assert.equal(result.members.length, 4);
  assert.equal(result.members[2].linkedUid, "C");
  assert(!stats.rosterOutOfSyncWithDraw(result.members, result.matches));
});

test("05 · 5명 중 미출전자가 빠져도 ABCD의 두 다른 팀 조합을 남긴다", () => {
  const previous = draw(players(5));
  const firstFour = previous.find(m => ![...m.team1.players,...m.team2.players].some(p => p.id === "E"));
  const rebuilt = logic.rebuildDrawKeepingScores("individual", four, [scored(firstFour)]);
  assert.equal(rebuilt.length, 3);
  assert.equal(rebuilt[0].id, firstFour.id);
  assert.equal(stats.remainingMatchCount(rebuilt), 2);
});

test("06, 08 · 교체 전 점수 보존, 남은 경기 완료 후 확정, 연동 회원 제거", () => {
  const changed = [...four.slice(0,3), member("E")];
  assert(stats.rosterOutOfSyncWithDraw(changed,first.matches));
  const rebuilt = logic.rebuildDrawKeepingScores("individual",changed,first.matches);
  assert.equal(rebuilt[0].id, first.matches[0].id);
  assert(stats.isRankingConfirmed(changed, rebuilt.map(scored)));
  assert.equal(apply(base, {kind:"remove",memberId:"B"}).game.members.length, 3);
});

test("11 · 명단 밖 만든이 점수 입력과 관람자 제한", () => {
  const roster = players(12).map(p => member(p.name));
  const game = { ...base, members: roster, matches: draw(roster), createdByUid:"Z" };
  const item = score(game.matches[0], "saved");
  assert.equal(applyGameEdit(game, item, "Z").game.matches[0].score1,21);
  assert(applyGameEdit(game, item, "Y").error);
});

test("설정한 점수에 먼저 도달한 팀만 승리하며 듀스와 동점은 허용하지 않는다", () => {
  for (const limit of [1, 11, 15, 21, 25, 30, 99]) {
    assert.equal(stats.maxEnterableScore(limit), limit);
    for (let a = 0; a <= limit + 1; a++) {
      for (let b = 0; b <= limit + 1; b++) {
        const accepted = stats.matchScoreSaveError(a, b, limit) === null;
        assert.equal(accepted, a !== b && Math.max(a, b) === limit, `${limit}점 경기 ${a} 대 ${b}`);
      }
    }
  }
  for (const [a, b] of [[22,20], [30,29], [21,-1], [20.5,21], [NaN,21]]) {
    assert(stats.matchScoreSaveError(a,b,21));
  }
});

test("첫 점수부터 목표점을 고정하고, 동시에 도착한 설정 변경과 잘못된 정정을 거절한다", async () => {
  const settings = limit => ({ kind: "settings", fields: { scoreLimit: limit } });
  for (const limit of [0, -1, 1.5, 100]) assert(apply(active, settings(limit)).error);
  assert(apply(active, settings(15), "B").error);
  const game = apply(active, settings(15)).game;
  assert.equal(game.gameSettings.scoreLimit, 15);
  docs.set("sharedGames/g", { createdByUid: "A", gameData: game });
  const submit = (id, edit) => commitGameEdit("g", { id, edit }, "A");
  const match = game.matches[0];
  const original = score(match, "old").edit;
  assert.equal((await submit("old", original)).status, "rejected");
  const saved = await submit("first", { ...original, score1: 15, score2: 14 });
  assert.equal(saved.status, "saved");
  assert.equal((await submit("stale-setting", settings(21))).status, "rejected");
  const correction = score(saved.game.matches[0], "correct").edit;
  assert.equal((await submit("deuce", { ...correction, score1: 16, score2: 14 })).status, "rejected");
  assert.equal((await submit("valid", { ...correction, score1: 9, score2: 15 })).status, "saved");
  const result = await submit("location", { kind: "settings", fields: { location: "체육관" } });
  assert.equal(result.game.gameSettings.scoreLimit, 15);
  assert.equal(result.game.gameSettings.location, "체육관");
  const next = score(game.matches[1], "next").edit;
  assert.equal((await submit("next", next)).status, "rejected");
  assert.equal((await submit("second", { ...next, score1: 15, score2: 0 })).status, "saved");
});

test("동일한 승리 점수에서 승수가 같을 때 누적 득실차로 정렬한다", () => {
  let game = active;
  const margins = [1, 8, 21];
  for (const [i, match] of active.matches.entries()) {
    const item = score(match, "game-" + i);
    item.edit.score2 = 21 - margins[i];
    const result = applyGameEdit(game, item, "A");
    assert(!result.error);
    game = result.game;
  }
  const rank = stats.buildRankingFromMatchesOnly(game.matches);
  assert.deepEqual(rank.map(p => [p.wins, p.pointDiff]), [[3,30], [1,12], [1,-14], [1,-28]]);
  assert.equal(stats.isRankingConfirmed(game.members, game.matches), true);
});

test("15, 16, 17 · 목록 조회 실패 보존, 보기만 나가기, 삭제된 경기 재생성 금지", async () => {
  const list = [{ id:"g",shareId:"g" }, { id:"h",shareId:"h" }];
  docs.set("userGameLists/A",{ list });
  docs.delete("sharedGames/g");
  failRead = true;
  await assert.rejects(leaveGame("A", "g", false, false));
  failRead = false;
  assert.deepEqual(docs.get("userGameLists/A").list, list);
  await leaveGame("A","g",false,false);
  assert.deepEqual(docs.get("userGameLists/A").list, [list[1]]);
  const gone = await commitGameEdit("g",score(active.matches[0],"gone"),"A");
  assert.equal(gone.status,"deleted");
  assert(!docs.has("sharedGames/g"));
});

test("03 · 오래된 인증과 문서 저장 실패 시 모든 데이터 보존, 재시도 시 정상 탈퇴", async () => {
  docs.clear();
  docs.set("sharedGames/g", { createdByUid:"A", gameData:active });
  docs.set("sharedGames/h", { createdByUid:"B", gameData:{...first, createdByUid:"B"} });
  docs.set("users/A", {});
  docs.set("userGameLists/A",{list:[{id:"h",shareId:"h"}]});
  const before = structuredClone(docs);
  oldLogin = true;
  assert.equal((await deleteCurrentAccount()).ok, false);
  assert.deepEqual(docs,before);
  oldLogin = false;
  rejectWrite = true;
  assert.equal((await deleteCurrentAccount()).ok, false);
  assert.deepEqual(docs,before);
  assert(!authDeleted);
  rejectWrite = false;
  denyAuthDelete = true;
  assert.equal((await deleteCurrentAccount()).ok, false);
  assert.deepEqual(docs.get("users/A"), before.get("users/A"));
  assert.deepEqual(docs.get("userGameLists/A"), before.get("userGameLists/A"));
  assert.deepEqual(docs.get("sharedGames/g"), before.get("sharedGames/g"));
  assert.equal(docs.get("sharedGames/h").gameData.members[0].linkedUid,"A");
  denyAuthDelete = false;
  assert.equal((await deleteCurrentAccount()).ok, true);
  assert(authDeleted);
  assert.deepEqual([...docs.keys()], ["sharedGames/h"]);
  assert(!docs.get("sharedGames/h").gameData.members.some(m=>m.linkedUid==="A"));
  assert.equal(docs.get("sharedGames/h").gameData.matches[0].score1,21);
});
