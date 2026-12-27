"use client";

import { Check } from "lucide-react";
import { matchScoreSaveError } from "@/lib/match-stats";
import { ProfileAvatar } from "./ProfileAvatar";
type ScorePlayer = {
  id: string;
  name: string;
  gender?: "M" | "F";
  linkedUid?: string | null;
};

type HistoryItem = {
  at: string;
  by: string;
  savedByName?: string | null;
  timeLabel: string;
};

export function ScoreMatchCard({
  index,
  team1,
  team2,
  score1,
  score2,
  isDone,
  isCurrent,
  isPlayable,
  statusLabel,
  canSelect,
  canRecordScores,
  showScoreActions,
  editing,
  input1,
  input2,
  scoreLimit,
  highlightMemberId,
  myUid,
  myPhotoUrl,
  savedByName,
  savedAtLabel,
  history,
  historyOpen,
  onTogglePlaying,
  onToggleHighlight,
  onStartEdit,
  onCancelEdit,
  onChangeScore,
  onSave,
  onToggleHistory,
}: {
  index: number;
  team1: ScorePlayer[];
  team2: ScorePlayer[];
  score1: number | null;
  score2: number | null;
  isDone: boolean;
  isCurrent: boolean;
  isPlayable: boolean;
  statusLabel: string;
  canSelect: boolean;
  canRecordScores: boolean;
  showScoreActions: boolean;
  editing: boolean;
  input1: string;
  input2: string;
  scoreLimit: number;
  highlightMemberId: string | null;
  myUid: string | null;
  myPhotoUrl?: string;
  savedByName: string | null;
  savedAtLabel: string;
  history: HistoryItem[];
  historyOpen: boolean;
  onTogglePlaying: () => void;
  onToggleHighlight: (id: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onChangeScore: (side: "s1" | "s2", value: string) => void;
  onSave: () => void;
  onToggleHistory: () => void;
}) {
  const railClass = isDone
    ? "bg-[#5b9cf5]"
    : isCurrent
      ? "bg-amber-400"
      : isPlayable
        ? "bg-green-500"
        : "bg-slate-300";
  const pointDiff = isDone && score1 != null && score2 != null ? Math.abs(score1 - score2) : null;
  const showEditor = showScoreActions && (!isDone || editing);
  const scoresReady = input1 !== "" && input2 !== "";
  const scoreError = showEditor && canRecordScores && (scoresReady || Math.max(Number(input1), Number(input2)) > scoreLimit)
    ? matchScoreSaveError(Number(input1), Number(input2), scoreLimit)
    : null;

  const renderPlayer = (player: ScorePlayer, side: "left" | "right") => {
    const highlighted = player.id === highlightMemberId;
    const photo = Boolean(myUid && player.linkedUid && myUid === player.linkedUid) ? myPhotoUrl : undefined;
    return (
      <button
        key={player.id}
        type="button"
        onClick={() => onToggleHighlight(player.id)}
        className={`flex w-full min-w-0 items-center gap-0.5 rounded-xl py-0.5 ${
          side === "right" ? "flex-row-reverse text-right" : "text-left"
        } ${highlighted ? "bg-amber-300" : ""}`}
      >
        <ProfileAvatar url={photo} name={player.name} gender={player.gender} size={52} compact linked={Boolean(player.linkedUid)} />
        <span className="keep-line min-w-0 flex-1 truncate text-base font-medium text-slate-800">{player.name}</span>
      </button>
    );
  };

  return (
    <article className="overflow-hidden rounded-2xl border border-[#d7e0ec] bg-white">
      <div className="flex">
        <div className={`flex w-8 shrink-0 flex-col items-center gap-1 py-2 text-white ${railClass}`}>
          <span className="text-base font-semibold leading-none">{index + 1}</span>
          {isDone ? (
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#22c55e]">
              <Check size={16} strokeWidth={3} aria-hidden />
            </span>
          ) : null}
        </div>
        <div className="min-w-0 flex-1 px-1 py-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-0.5">
            <div className="min-w-0 space-y-1.5">{team1.map((player) => renderPlayer(player, "left"))}</div>
            <div className="flex min-w-[3.75rem] flex-col items-center justify-center px-0.5">
              {isDone ? (
                <>
                  <p className="keep-line text-2xl font-bold leading-none text-[#e23b3b] font-numeric">
                    {score1 ?? 0} : {score2 ?? 0}
                  </p>
                  <p className="keep-line mt-1 text-base text-slate-500">점수차 {pointDiff}</p>
                </>
              ) : (
                <p className="keep-line text-base text-slate-400">점수 없음</p>
              )}
            </div>
            <div className="min-w-0 space-y-1.5">{team2.map((player) => renderPlayer(player, "right"))}</div>
          </div>

          {showEditor ? (
            <div className="mt-2 flex items-center justify-center gap-2">
              <input
                type="number"
                min={0}
                max={scoreLimit}
                inputMode="numeric"
                aria-invalid={Boolean(scoreError)}
                placeholder="0"
                value={input1}
                onChange={e => onChangeScore("s1", e.target.value)}
                disabled={!canRecordScores}
                className="h-12 w-16 rounded-xl border border-slate-200 bg-white text-center text-xl font-semibold text-slate-800 font-numeric focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:opacity-60"
                aria-label="왼쪽 점수"
              />
              <span className="text-xl font-semibold text-slate-500">:</span>
              <input
                type="number"
                min={0}
                max={scoreLimit}
                inputMode="numeric"
                aria-invalid={Boolean(scoreError)}
                placeholder="0"
                value={input2}
                onChange={e => onChangeScore("s2", e.target.value)}
                disabled={!canRecordScores}
                className="h-12 w-16 rounded-xl border border-slate-200 bg-white text-center text-xl font-semibold text-slate-800 font-numeric focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:opacity-60"
                aria-label="오른쪽 점수"
              />
            </div>
          ) : null}

          {scoreError && <p role="alert" className="mt-2 text-center text-sm text-red-700">{scoreError}</p>}

          {showScoreActions ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => canSelect && onTogglePlaying()}
                className={`keep-line min-h-11 rounded-xl border text-base font-medium ${
                  isDone
                    ? "border-slate-200 bg-slate-50 text-slate-500"
                    : isCurrent
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : isPlayable
                        ? "border-green-200 bg-green-50 text-green-700"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                } ${canSelect ? "btn-tap" : "cursor-default"}`}
              >
                {statusLabel}
              </button>
              {isDone && !editing ? (
                <button
                  type="button"
                  onClick={onStartEdit}
                  disabled={!canRecordScores}
                  className="keep-line min-h-11 rounded-xl border border-slate-200 bg-white text-base font-medium text-slate-700 btn-tap disabled:opacity-50"
                >
                  점수 고치기
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSave}
                  disabled={!canRecordScores || Boolean(scoreError)}
                  className="keep-line min-h-11 rounded-xl bg-[#0071e3] text-base font-semibold text-white btn-tap disabled:opacity-50"
                >
                  저장
                </button>
              )}
            </div>
          ) : null}

          {showScoreActions && isDone && editing ? (
            <button
              type="button"
              onClick={onCancelEdit}
              className="keep-line mt-2 min-h-11 w-full rounded-xl bg-slate-100 text-base font-medium text-slate-700 btn-tap"
            >
              고치기 취소
            </button>
          ) : null}

          {showScoreActions && (savedByName || savedAtLabel || history.length > 0) ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-slate-500">
              {savedByName ? <span className="keep-line">기록 {savedByName}</span> : null}
              {savedAtLabel ? <span className="keep-line">{savedAtLabel}</span> : null}
              {history.length > 0 ? (
                <button type="button" onClick={onToggleHistory} className="icon-btn keep-line text-[#0071e3]">
                  기록 보기
                </button>
              ) : null}
            </div>
          ) : null}

          {historyOpen && history.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {history.map((item, historyIndex) => (
                <li key={`${item.at}-${historyIndex}`} className="text-base text-slate-600">
                  {item.savedByName || "기록"} {item.timeLabel}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </article>
  );
}
