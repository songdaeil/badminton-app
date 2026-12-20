"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { addGameToList, buildGameDataPayload, createGameId, DEFAULT_GAME_SETTINGS, DEFAULT_MYINFO, loadGame, loadGameList, removeGameFromList, saveGame, saveGameList, saveMyInfo } from "@/lib/game-storage";
import type { GameData, GameSettings, MyInfo, StartMethod } from "@/lib/game-storage";
import { parseRosterText } from "@/lib/roster-text";
import { ensureFirebase, getAuthInstance, getDb } from "@/lib/firebase";
import { getCurrentUserUid, getRemoteProfile, setRemoteProfile } from "@/lib/profile-sync";
import { deleteCurrentAccount } from "@/lib/account";
import { addSharedGame, deleteSharedGame, getFirestorePayloadSize, getSharedGame, isSyncAvailable, mergeGameData, shouldSkipSharedGameUpload, subscribeSharedGame, unlinkUidFromSharedGame, uploadSharedGameIfNeeded, type SharedGameWriteResult } from "@/lib/sync";
import {
  confirmPhoneCode,
  confirmPhoneReauth,
  getCurrentPhoneUser,
  startPhoneAuth,
  startPhoneReauth,
  signOutPhone,
} from "@/lib/phone-auth";
import { onAuthStateChanged, signOut as firebaseSignOut, type ConfirmationResult } from "firebase/auth";
import type { FriendPerson, GameMode, Grade, Member, Match } from "./types";
import { IconCategoryUser, IconCategoryUsers, IconCategoryUsersRound } from "./components/category-icons";
import { NavIconGameList, NavIconGameMode, NavIconMyInfo } from "./components/nav-icons";
import { useGameListSync } from "@/app/hooks/useGameListSync";
import { applyMyProfileToMembers, buildRankingFromMatchesOnly, gameHasRecordedScore, isFinishedScore, isRankingConfirmed, isTieScore, matchPlayersOnRoster, matchScoreSaveError, maxEnterableScore, remainingMatchCount, recomputeMemberStatsFromMatches, resolveMyProfileMemberId, rosterOutOfSyncWithDraw } from "@/lib/match-stats";
import { detailStepForGame, formatGameWhen, gameListMeta, gameListTitle, gameStage, pickCurrentActionGameId, sortGameIdsForList } from "@/lib/game-flow";
import {
  createId,
  formatEstimatedDuration,
  formatSavedAt,
  FORMAT_CATALOG,
  GAME_MODES,
  getMaxCourts,
  getTargetTotalGames,
  generateMatchesByGameMode,
  rebuildDrawKeepingScores,
  GRADE_ORDER,
  MINUTES_PER_21PT_GAME,
  TIME_OPTIONS_30MIN,
} from "@/lib/game-mode-utils";
import { LOGIN_GATE_KEY, NAV_ORDER, PRIMARY, PRIMARY_LIGHT, PENDING_SHARE_KEY, PROFILE_UPLOADED_KEY, CONTACT_EMAIL, HAD_PHONE_LOGIN_KEY } from "@/app/constants";
import { CreateFormatCatalog } from "@/app/components/CreateFormatCatalog";
import { FormatModeIcon } from "@/app/components/format-mode-icons";
import { ShuttlecockIcon } from "@/app/components/shuttlecock-icon";
import { WhistleIcon } from "@/app/components/whistle-icon";
import { myWinRecordsByMode } from "@/lib/my-record";
import { isAdminUid } from "@/lib/admin";
import { CalendarDays, ChevronLeft, CircleHelp, ClipboardList, LayoutGrid, LogOut, Mail, Medal, Trophy, UserRound, Users } from "lucide-react";
import { ProfileAvatar } from "@/app/components/ProfileAvatar";
import { ScoreMatchCard } from "@/app/components/ScoreMatchCard";
import { ProfileDecorateForm } from "@/app/components/ProfileDecorateForm";
import { FriendBook } from "@/app/components/FriendBook";
import { FriendPicker } from "@/app/components/FriendPicker";

function applySharedWriteResult(
  result: SharedGameWriteResult | void,
  data: GameData | undefined,
  setBytes: (n: number) => void,
  setToast: (s: string | null) => void
) {
  if (!result?.ok) return;
  if (data) setBytes(getFirestorePayloadSize(data));
  if (result.conflicts.length > 0) {
    setToast("다른 사람이 먼저 저장한 점수가 있어 그 매치는 덮지 않았습니다.");
    setTimeout(() => setToast(null), 4000);
  }
}

function shareLinkCopiedMessage(data: GameData): string {
  if (gameHasRecordedScore(data.matches)) {
    return "카톡에 붙여 넣어 보내 주세요. 받은 사람은 목록에 넣고 볼 수 있습니다.";
  }
  if ((data.matches ?? []).length > 0) {
    return "카톡에 붙여 넣어 보내 주세요. 받은 사람은 명단에 들어가고, 대진에 넣으려면 대진을 다시 만들어야 합니다.";
  }
  return "카톡에 붙여 넣어 보내 주세요. 받은 사람은 명단과 목록에 들어갑니다.";
}

function mergeRemoteGame(localId: string, remote: GameData, shareId: string, uid?: string | null): GameData {
  const local = loadGame(localId);
  return { ...mergeGameData({ ...remote, shareId }, { ...local, shareId }, uid), shareId };
}

function rosterNeedsRedrawMessage(memberCount: number, minPlayers: number, maxPlayers: number, remainingGames = 0): string {
  const remain = remainingGames > 0 ? ` 남은 경기 ${remainingGames}.` : "";
  if (memberCount < minPlayers) {
    return `사람을 ${minPlayers}명까지 다시 모으세요.${remain}`;
  }
  if (memberCount > maxPlayers) {
    return `명단과 대진이 다릅니다. 인원은 ${maxPlayers}명까지입니다.${remain}`;
  }
  return `명단과 대진이 다릅니다. 연동된 사람이 대진을 다시 만들 수 있습니다.${remain}`;
}

function parseShareParam(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(t);
    const q = u.searchParams.get("share");
    if (q) return q;
  } catch {
    /* 링크가 아니면 아래 규칙 */
  }
  const m = t.match(/share=([^&\s]+)/);
  if (m) return decodeURIComponent(m[1]);
  if (/^[A-Za-z0-9_-]{8,}$/.test(t)) return t;
  return null;
}

/** 내 프로필을 명단에 넣는다. 이미 있으면 그 칸을 나로 표시하고, 가득 차면 넣지 않는다. */
function joinSelfToGameData(
  data: GameData,
  profile: { uid?: string | null; name?: string; gender?: "M" | "F"; grade?: Grade }
): GameData {
  const uid = profile.uid;
  const name = profile.name?.trim() ?? "";
  if (!uid || !name) return data;
  const members = data.members ?? [];
  const existing = members.find((m) => m.linkedUid === uid);
  if (existing) {
    return { ...data, myProfileMemberId: existing.id };
  }
  const mode = GAME_MODES.find((m) => m.id === data.gameMode) ?? GAME_MODES[0];
  if (data.startMethod === "signup" && data.signupOpen === false) return data;
  const cap = data.signupSlots && data.signupSlots > 0 ? Math.min(data.signupSlots, mode.maxPlayers ?? 12) : (mode.maxPlayers ?? 12);
  if (members.length >= cap) return data;
  const newId = createId();
  return {
    ...data,
    members: [
      ...members,
      {
        id: newId,
        name,
        gender: profile.gender === "F" ? "F" : "M",
        grade: profile.grade === "A" || profile.grade === "B" || profile.grade === "C" ? profile.grade : "D",
        wins: 0,
        losses: 0,
        pointDiff: 0,
        linkedUid: uid,
      },
    ],
    myProfileMemberId: newId,
  };
}

/** 경기 방식 카테고리 (상단 탭). 羽时代 참고: 복식/단식/단체 */
const GAME_CATEGORIES = [
  { id: "doubles", label: "복식", Icon: IconCategoryUsers },
  { id: "singles", label: "단식", Icon: IconCategoryUser },
  { id: "team", label: "단체", Icon: IconCategoryUsersRound },
] as const;

const MAX_MEMBERS = 12;

function recentPeopleFromGames(excludeName: string): FriendPerson[] {
  const out: FriendPerson[] = [];
  const seen = new Set<string>();
  for (const id of loadGameList()) {
    for (const member of loadGame(id).members ?? []) {
      const name = member.name?.trim();
      if (!name || name === excludeName || seen.has(name)) continue;
      seen.add(name);
      out.push({ id: member.id, name, gender: member.gender, grade: member.grade });
    }
  }
  return out;
}

export function GameView({ gameId }: { gameId: string | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [members, setMembers] = useState<Member[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [scoreInputs, setScoreInputs] = useState<Record<string, { s1: string; s2: string }>>({});
  const [editingScoreMatchId, setEditingScoreMatchId] = useState<string | null>(null);
  const [historyMatchId, setHistoryMatchId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  /** 사용자 정의 경기 이름 (경기 목록 메인 표기) */
  const [gameName, setGameName] = useState<string>("");
  /** 선택된 경기 방식 id (저장·로드 반영) */
  const [gameModeId, setGameModeId] = useState<string>(GAME_MODES[0].id);
  /** 경기 방식 카테고리 탭 (복식/단식/대항전/단체/기타) */
  const [gameModeCategoryId, setGameModeCategoryId] = useState<string>(() => GAME_MODES[0].categoryId ?? GAME_CATEGORIES[0].id);
  const [formatExampleId, setFormatExampleId] = useState<string | null>(null);
  const [formatIntroId, setFormatIntroId] = useState<string | null>(null);
  const [startMethodModeId, setStartMethodModeId] = useState<string | null>(null);
  const [pasteModeId, setPasteModeId] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [friendPickerOpen, setFriendPickerOpen] = useState(false);
  const [gameStartMethod, setGameStartMethod] = useState<StartMethod>("court");
  const [signupSlots, setSignupSlots] = useState(8);
  const [signupOpen, setSignupOpen] = useState(false);
  const [gameClubName, setGameClubName] = useState("");
  const [listFilter, setListFilter] = useState<"all" | "mine" | "joined">("all");
  /** 경기 설정: 언제, 어디서, 한 경기당 몇 점 (선택한 경기 방식 기준) */
  const [gameSettings, setGameSettings] = useState<GameSettings>(() => ({ ...DEFAULT_GAME_SETTINGS }));
  /** 사용자가 선택한 '진행중' 매치 id 목록 (여러 코트 병렬 진행 가능) */
  const [selectedPlayingMatchIds, setSelectedPlayingMatchIds] = useState<string[]>([]);
  const [playingUpdatedAt, setPlayingUpdatedAt] = useState<string | undefined>(undefined);
  /** 전화 인증된 Firebase 세션이 있을 때만 true. 세션 깃발이 아니라 Auth 상태가 기준 */
  const [loginGatePassed, setLoginGatePassed] = useState(false);
  /** Firebase Auth 첫 응답 전에는 계정 만들기 화면을 보여 주지 않음 */
  const [authReady, setAuthReady] = useState(false);
  const [hadPhoneLogin, setHadPhoneLogin] = useState(false);
  /** 오프라인 미지원: 네트워크 연결 여부. false면 쓰기 차단·배너 표시 */
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  /** 로그인한 사용자 UID (프로필 Firestore 동기화용) */
  const [authUid, setAuthUid] = useState<string | null>(null);
  /** 이 uid의 서버 프로필이 있을 때만 true. 기기 깃발을 쓰지 않아 이전 계정과 섞이지 않음 */
  const [hasUploadedProfileAfterLogin, setHasUploadedProfileAfterLogin] = useState(false);
  /** 서버 프로필 조회가 끝나기 전에는 온보딩을 보여주지 않음 (재방문 시 빈 폼이 깜빡이지 않게) */
  const [profileCheckDone, setProfileCheckDone] = useState(false);
  /** 전화번호 로그인: 단계(idle | sending | code), 입력값, 에러, 인증 결과 */
  const [phoneStep, setPhoneStep] = useState<"idle" | "sending" | "code" | "error">("idle");
  const [phoneNumberInput, setPhoneNumberInput] = useState("");
  const [phoneCodeInput, setPhoneCodeInput] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const phoneConfirmationResultRef = useRef<ConfirmationResult | null>(null);
  /** 하단 네비로 이동하는 화면: setting(경기 세팅) | record(경기 목록) | myinfo(나의 정보). 새로고침 시 마지막 탭 복원 */
  const [navView, setNavView] = useState<"setting" | "record" | "myinfo">(() => {
    if (typeof window === "undefined") return "setting";
    const saved = sessionStorage.getItem("badminton_nav_view");
    if (saved === "setting" || saved === "myinfo" || saved === "record") return saved;
    return "setting";
  });
  /** 경기 목록에서 선택한 경기 id (목록에서 하나 고르면 이 경기 로드) */
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  /** 경기 목록 카드별 ... 메뉴 열린 카드 id */
  const [listMenuOpenId, setListMenuOpenId] = useState<string | null>(null);
  /** 공유 링크 복사 완료 메시지 (잠깐 표시) */
  const [shareToast, setShareToast] = useState<string | null>(null);
  /** 경기 방식 도움말 팝업 */
  const [showGameModeHelp, setShowGameModeHelp] = useState(false);
  /** 경기 목록 도움말 팝업 */
  const [showRecordHelp, setShowRecordHelp] = useState(false);
  /** 앱 기준 나의 정보 (로그인, 클럽) - 로컬 저장 */
  const [myInfo, setMyInfo] = useState<MyInfo>(() => ({ ...DEFAULT_MYINFO }));
  /** 이 경기에서 '나'로 선택한 참가자 id (승률 통계용) */
  const [myProfileMemberId, setMyProfileMemberId] = useState<string | null>(null);
  /** 경기 목록에서 이름 클릭 시 하이라이트할 멤버 id (파트너/상대 직관 확인용) */
  const [highlightMemberId, setHighlightMemberId] = useState<string | null>(null);
  /** 카카오 로그인 진행 중 / 메시지 */
  /** 나의 정보에서 로그아웃 등 안내 메시지 (잠깐 표시) */
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  /** 나의 프로필: 상세 수정 폼 열림 여부 */
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  /** 프로필 수정 창 퇴장 애니메이션 재생 중 (좌→우 슬라이드 아웃 후 언마운트) */
  const [profileEditClosing, setProfileEditClosing] = useState(false);
  /** 경기 상세 퇴장 애니메이션 재생 중 (우측으로 슬라이드 아웃 후 목록으로) */
  const [recordDetailClosing, setRecordDetailClosing] = useState(false);
  /** 경기 생성 전 확인 모달 (종료/진행 중인 경기 있을 때) */
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [showWithdrawConfirm, setShowWithdrawConfirm] = useState(false);
  const [withdrawStep, setWithdrawStep] = useState<"ask" | "sending" | "code" | "verifying">("ask");
  const [withdrawCodeInput, setWithdrawCodeInput] = useState("");
  const [withdrawError, setWithdrawError] = useState("");
  const withdrawConfirmationRef = useRef<ConfirmationResult | null>(null);
  const [detailStep, setDetailStep] = useState<"people" | "draw" | "score" | "result">("people");
  const [finishedRosterOpen, setFinishedRosterOpen] = useState(false);
  const [joinLinkOpen, setJoinLinkOpen] = useState(false);
  const [joinLinkInput, setJoinLinkInput] = useState("");
  /** 경기 생성 후 명단이 바뀌지 않았으면 버튼 비활성화. 명단 변경 시 true로 바꿔 다시 활성화 */
  const [rosterChangedSinceGenerate, setRosterChangedSinceGenerate] = useState(true);
  /** Firestore에서 내려온 데이터 적용 시 다음 save 시 Firestore 업로드 스킵 */
  const skipNextFirestorePush = useRef(false);
  /** Firestore 업로드 디바운스 (편집 시 매 입력마다 업로드하지 않도록) */
  const firestorePushTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 저장(로컬+Firestore) 디바운스용: 마지막 payload와 타이머. 편집 시 렉 방지 */
  const saveDebounceRef = useRef<{ id: string; payload: GameData } | null>(null);
  const saveDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const SAVE_DEBOUNCE_MS = 400;
  /** 구독으로 원격 데이터 적용 시, 입력 중인 점수(미저장)를 덮어쓰지 않도록 최신 scoreInputs 참조 */
  const scoreInputsRef = useRef<Record<string, { s1: string; s2: string }>>({});
  /** 경기 요약(이름/날짜/시간/장소/승점) 입력 포커스 중이면 원격 데이터로 덮어쓰지 않음 → 백스페이스 등 편집 정상 동작 */
  const gameSummaryFocusedRef = useRef(false);
  /** 명단 추가/삭제 직후 이 시간(ms)까지는 원격 members 적용 스킵 → 추가가 즉시 덮어씌워지는 것 방지 */
  const rosterEditCooldownUntilRef = useRef(0);
  /** 진행 버튼(진행/가능 토글) 누른 직후 이 시간(ms)까지는 원격 playingMatchIds 적용 스킵 → 다른 경기로 진행 옮겨도 유지 */
  const playingSelectionCooldownUntilRef = useRef(0);
  /** 경기 현황 저장 버튼 누른 직후 이 시간(ms)까지는 원격 matches/점수 적용 스킵 → 저장 후 다시 돌아가는 현상 방지 */
  const saveResultCooldownUntilRef = useRef(0);
  /** 공유 경기 진입 후 로드 직후 이 시간(ms) 동안은 구독 첫 스냅샷으로 state 덮어쓰지 않음 → 경기 생성 등이 동작하도록 */
  const sharedGameLoadDoneAtRef = useRef(0);
  /** 경기 생성 직후 이 시간(ms) 동안은 구독의 빈/구버전 원격 데이터로 matches 덮어쓰지 않음 */
  const matchGenerateDoneAtRef = useRef(0);
  /** 경기 결과 저장 연타 시 Firestore 업로드 한 번만(디바운스) → 완료 순서 뒤바뀜으로 이전 값 덮어쓰기 방지 */
  const saveResultFirestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const SAVE_RESULT_FIRESTORE_DEBOUNCE_MS = 500;
  /** 로드/구독에서 '현재 명단·경기'와 비교할 때 사용 (state와 동기화) */
  const membersRef = useRef<Member[]>([]);
  const matchesRef = useRef<Match[]>([]);
  const autoOpenedGameRef = useRef(false);
  membersRef.current = members;
  matchesRef.current = matches;
  /** applyMyProfileToMembers에 넘길 나의 프로필 객체 (한 곳에서만 정의해 7곳에서 재사용) */
  const myProfileForMembers = useMemo(() => ({ name: myInfo.name, gender: myInfo.gender, grade: myInfo.grade ?? "D", uid: myInfo.uid }), [myInfo.name, myInfo.gender, myInfo.grade, myInfo.uid]);
  useEffect(() => {
    scoreInputsRef.current = scoreInputs;
  }, [scoreInputs]);
  /** 경기 목록에서 공유(shareId) 카드 최신 데이터 갱신 후 리스트 다시 그리기용 */
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const { syncGameListToFirebase, refreshListFromRemote, bumpApplyGeneration, refreshListDisplay } = useGameListSync(
    authUid,
    useCallback(() => setListRefreshKey((k) => k + 1), [])
  );
  const enrollGameInMyList = useCallback((localId: string) => {
    addGameToList(localId);
    bumpApplyGeneration();
    refreshListDisplay();
    syncGameListToFirebase({ added: localId });
  }, [bumpApplyGeneration, refreshListDisplay, syncGameListToFirebase]);
  /** 경기 목록 상세·프로필 수정 등 섹션 하위 오버레이 열림 시 true → 캐러셀 스와이프 무시 */
  const overlayOpenRef = useRef(false);
  /** 오버레이(도움말·확인 모달) 스와이프 제스처용 */
  const overlayTouchStartRef = useRef({ x: 0, y: 0 });
  /** 본문 스크롤 영역 (당겨서 새로고침·백키 처리용) */
  const mainRef = useRef<HTMLElement | null>(null);
  /** 당겨서 새로고침: 터치 시작 시 Y·scrollTop, 터치 중 최대 당긴 거리 */
  const pullRef = useRef({ startY: 0, startScrollTop: 0, maxPull: 0 });
  /** 당겨서 새로고침 제스처가 시작된 시점의 섹션 (프로필 덮어쓰기는 나의 정보에서만 수행) */
  const pullSectionRef = useRef<"setting" | "record" | "myinfo">("setting");
  /** 경기 방식 섹션 재렌더 트리거 */
  const [settingRefreshKey, setSettingRefreshKey] = useState(0);
  /** 방금 Firestore에 업로드한 용량(바이트). 공유 경기 열람 시 표시 */
  const [lastFirestoreUploadBytes, setLastFirestoreUploadBytes] = useState<number | null>(null);
  const effectiveGameId = gameId ?? selectedGameId;
  /** 경기 상세에서 만든이(createdByUid 일치)만 요약·명단 수정·대진 생성 가능 */
  const isGameOwner = useMemo(() => {
    if (effectiveGameId == null) return false;
    const existing = loadGame(effectiveGameId);
    const uid = myInfo.uid ?? getCurrentUserUid();
    return Boolean(uid && existing.createdByUid && uid === existing.createdByUid);
  }, [effectiveGameId, myInfo.uid]);
  const isGameSummaryEditable = isGameOwner;
  const isOnRoster = useMemo(() => {
    const uid = myInfo.uid ?? getCurrentUserUid();
    return Boolean(uid && members.some((m) => m.linkedUid === uid));
  }, [members, myInfo.uid]);
  const canManageGame = isGameOwner || isOnRoster;
  const hasSavedScore = useMemo(
    () => gameHasRecordedScore(matches),
    [matches]
  );
  const rosterOutOfSync = useMemo(
    () => rosterOutOfSyncWithDraw(members, matches),
    [members, matches]
  );
  const canRecordScores = isOnRoster;
  const remainingGames = remainingMatchCount(matches);
  const rankingConfirmed = isRankingConfirmed(members, matches);
  const gameMode = GAME_MODES.find((m) => m.id === gameModeId) ?? GAME_MODES[0];
  /** 테이블 내 직접입력 행: 새 참가자 입력값 */
  const [newMemberName, setNewMemberName] = useState("");
  const [newMemberGender, setNewMemberGender] = useState<"M" | "F">("M");
  const [newMemberGrade, setNewMemberGrade] = useState<Grade>("B");

  useLayoutEffect(() => {
    const applyLoadedGame = (data: ReturnType<typeof loadGame>) => {
      const loadedMembers = data.members ?? [];
      const loadedMatches = data.matches ?? [];
      const hadEmptyLoad = loadedMembers.length === 0 && loadedMatches.length === 0;
      const userAlreadyAddedMembers = hadEmptyLoad && membersRef.current.length > 0;
      if (!userAlreadyAddedMembers) {
        const membersWithCorrectStats = recomputeMemberStatsFromMatches(loadedMembers, loadedMatches);
        setMembers(membersWithCorrectStats);
        setMatches(loadedMatches);
        setMyProfileMemberId(resolveMyProfileMemberId(loadedMembers, myInfo.uid ?? getCurrentUserUid(), myInfo.name));
        const inputs: Record<string, { s1: string; s2: string }> = {};
        for (const m of loadedMatches) {
          inputs[m.id] = { s1: m.score1 != null ? String(m.score1) : "", s2: m.score2 != null ? String(m.score2) : "" };
        }
        setScoreInputs(inputs);
        const matchIdSet = new Set(loadedMatches.map((m) => String(m.id)));
        const validPlayingIds = (data.playingMatchIds ?? []).filter((pid) => matchIdSet.has(pid));
        setSelectedPlayingMatchIds(validPlayingIds);
        setPlayingUpdatedAt(data.playingUpdatedAt ?? undefined);
        setRosterChangedSinceGenerate(
          loadedMatches.length === 0 || rosterOutOfSyncWithDraw(loadedMembers, loadedMatches)
        );
      }
      setHighlightMemberId(null);
      setGameName(typeof data.gameName === "string" && data.gameName.trim() ? data.gameName.trim() : "");
      const loadedModeId = data.gameMode && GAME_MODES.some((m) => m.id === data.gameMode) ? data.gameMode! : GAME_MODES[0].id;
      setGameModeId(loadedModeId);
      const loadedMode = GAME_MODES.find((m) => m.id === loadedModeId) ?? GAME_MODES[0];
      setGameModeCategoryId(loadedMode.categoryId ?? GAME_CATEGORIES[0].id);
      const baseSettings = data.gameSettings ?? { ...DEFAULT_GAME_SETTINGS };
      const rawScore = baseSettings.scoreLimit;
      const validScore = typeof rawScore === "number" && rawScore >= 1 && rawScore <= 99 ? rawScore : (loadedMode.defaultScoreLimit ?? 21);
      const validTime = TIME_OPTIONS_30MIN.includes(baseSettings.time) ? baseSettings.time : TIME_OPTIONS_30MIN[0];
      setGameSettings({ ...baseSettings, scoreLimit: validScore, time: validTime });
      setGameStartMethod(data.startMethod ?? "court");
      setSignupSlots(typeof data.signupSlots === "number" && data.signupSlots > 0 ? data.signupSlots : (loadedMode.maxPlayers ?? 8));
      setSignupOpen(data.signupOpen === true);
      setGameClubName(typeof data.clubName === "string" ? data.clubName : "");
    };

    if (effectiveGameId === null) {
      setMembers([]);
      setMatches([]);
      setGameName("");
      setGameModeId(GAME_MODES[0].id);
      setGameModeCategoryId(GAME_MODES[0].categoryId ?? GAME_CATEGORIES[0].id);
      setGameSettings({ ...DEFAULT_GAME_SETTINGS });
      setScoreInputs({});
      setSelectedPlayingMatchIds([]);
      setPlayingUpdatedAt(undefined);
      setMyProfileMemberId(null);
      setHighlightMemberId(null);
      setRosterChangedSinceGenerate(true);
      setMounted(true);
      return;
    }
    const id = effectiveGameId;
    applyLoadedGame(loadGame(id));
    setMounted(true);
    let cancelled = false;
    (async () => {
      let data = loadGame(id);
      if (data.shareId && isSyncAvailable()) {
        const remote = await getSharedGame(data.shareId);
        if (cancelled) return;
        if (remote) {
          const uid = myInfo.uid ?? getCurrentUserUid();
          const merged = mergeRemoteGame(id, remote, data.shareId, uid);
          saveGame(id, merged);
          data = merged;
          const remoteHasSelf = Boolean(uid && (remote.members ?? []).some((m) => m.linkedUid === uid));
          const mergedHasSelf = Boolean(uid && (merged.members ?? []).some((m) => m.linkedUid === uid));
          const localSaved = (merged.matches ?? []).filter((m) => isFinishedScore(m)).length;
          const remoteSaved = (remote.matches ?? []).filter((m) => isFinishedScore(m)).length;
          if ((!remoteHasSelf && mergedHasSelf) || localSaved > remoteSaved) {
            uploadSharedGameIfNeeded(merged)
              .then((result) => applySharedWriteResult(result, merged, setLastFirestoreUploadBytes, setShareToast))
              .catch(() => {});
          }
        }
      }
      if (cancelled) return;
      applyLoadedGame(data);
      if (data.shareId) sharedGameLoadDoneAtRef.current = Date.now();
    })();
    return () => { cancelled = true; };
  }, [effectiveGameId]);

  /** 경기 상세 이탈 시(목록으로·다른 섹션 이동 등) 공통: 디바운스·타이머 정리 후 로컬 최신값 저장 및 Firestore 업로드 */
  useEffect(() => {
    return () => {
      if (effectiveGameId == null) return;
      const leavingId = effectiveGameId;
      if (saveDebounceTimerRef.current) {
        clearTimeout(saveDebounceTimerRef.current);
        saveDebounceTimerRef.current = null;
      }
      const pending = saveDebounceRef.current;
      if (pending && pending.id === leavingId) {
        saveGame(leavingId, pending.payload);
        saveDebounceRef.current = null;
      }
      if (saveResultFirestoreTimerRef.current) {
        clearTimeout(saveResultFirestoreTimerRef.current);
        saveResultFirestoreTimerRef.current = null;
      }
      const data = loadGame(leavingId);
      saveGame(leavingId, data);
      uploadSharedGameIfNeeded(data)
        .then((result) => applySharedWriteResult(result, data, setLastFirestoreUploadBytes, setShareToast))
        .catch(() => {});
    };
  }, [effectiveGameId]);

  /** shareId가 있는 경기 열람 시 Firestore 실시간 구독 → 원격 변경 시 로컬 저장 후 state 반영 */
  useEffect(() => {
    if (effectiveGameId == null || typeof window === "undefined") return;
    const data = loadGame(effectiveGameId);
    const shareId = data.shareId;
    if (!shareId) return;
    let unsub: (() => void) | null = null;
    ensureFirebase().then(() => {
      if (!isSyncAvailable()) return;
      unsub = subscribeSharedGame(
        shareId,
        (remote) => {
      const avoidOverwriteMs = 2500;
      if (sharedGameLoadDoneAtRef.current > 0 && Date.now() - sharedGameLoadDoneAtRef.current < avoidOverwriteMs) return;
      const remoteMatchCount = remote.matches?.length ?? 0;
      const justGeneratedLocally =
        matchGenerateDoneAtRef.current > 0 &&
        Date.now() - matchGenerateDoneAtRef.current < 3000 &&
        remoteMatchCount < matchesRef.current.length;
      if (justGeneratedLocally) return;
      const uid = myInfo.uid ?? getCurrentUserUid();
      const merged = mergeRemoteGame(effectiveGameId, remote, shareId, uid);
      const remoteHasSelf = Boolean(uid && (remote.members ?? []).some((m) => m.linkedUid === uid));
      const mergedHasSelf = Boolean(uid && (merged.members ?? []).some((m) => m.linkedUid === uid));
      skipNextFirestorePush.current = true;
      saveGame(effectiveGameId, merged);
      if (!remoteHasSelf && mergedHasSelf && !gameHasRecordedScore(merged.matches)) {
        uploadSharedGameIfNeeded(merged)
          .then((result) => applySharedWriteResult(result, merged, setLastFirestoreUploadBytes, setShareToast))
          .catch(() => {});
      }
      const inSaveResultCooldown = Date.now() < saveResultCooldownUntilRef.current;
      const inRosterCooldown = Date.now() < rosterEditCooldownUntilRef.current;
      if (!inRosterCooldown && !inSaveResultCooldown) {
        const membersWithCorrectStats = recomputeMemberStatsFromMatches(merged.members, merged.matches);
        setMembers(membersWithCorrectStats);
        setMyProfileMemberId(resolveMyProfileMemberId(merged.members, uid, myInfo.name));
        setRosterChangedSinceGenerate(
          (merged.matches?.length ?? 0) === 0 || rosterOutOfSyncWithDraw(merged.members, merged.matches)
        );
      }
      if (!gameSummaryFocusedRef.current) {
        setGameName(typeof merged.gameName === "string" && merged.gameName.trim() ? merged.gameName.trim() : "");
        const loadedModeId = merged.gameMode && GAME_MODES.some((m) => m.id === merged.gameMode) ? merged.gameMode! : GAME_MODES[0].id;
        setGameModeId(loadedModeId);
        const loadedMode = GAME_MODES.find((m) => m.id === loadedModeId) ?? GAME_MODES[0];
        setGameModeCategoryId(loadedMode.categoryId ?? GAME_CATEGORIES[0].id);
        const baseSettings = merged.gameSettings ?? { ...DEFAULT_GAME_SETTINGS };
        const rawScore = baseSettings.scoreLimit;
        const validScore = typeof rawScore === "number" && rawScore >= 1 && rawScore <= 99 ? rawScore : (loadedMode.defaultScoreLimit ?? 21);
        const validTime = TIME_OPTIONS_30MIN.includes(baseSettings.time) ? baseSettings.time : TIME_OPTIONS_30MIN[0];
        setGameSettings({ ...baseSettings, scoreLimit: validScore, time: validTime });
        setGameStartMethod(merged.startMethod ?? "court");
        setSignupSlots(typeof merged.signupSlots === "number" && merged.signupSlots > 0 ? merged.signupSlots : (loadedMode.maxPlayers ?? 8));
        setSignupOpen(merged.signupOpen === true);
        setGameClubName(typeof merged.clubName === "string" ? merged.clubName : "");
      }
      if (!inSaveResultCooldown) {
        setMatches(merged.matches);
        const currentInputs = scoreInputsRef.current;
        const inputs: Record<string, { s1: string; s2: string }> = {};
        for (const m of merged.matches) {
          const fromRemote = { s1: m.score1 != null ? String(m.score1) : "", s2: m.score2 != null ? String(m.score2) : "" };
          const local = currentInputs[m.id];
          if (local && (local.s1 !== fromRemote.s1 || local.s2 !== fromRemote.s2)) {
            inputs[m.id] = local;
          } else {
            inputs[m.id] = fromRemote;
          }
        }
        setScoreInputs(inputs);
      }
      const inPlayingCooldown = Date.now() < playingSelectionCooldownUntilRef.current;
      if (!inPlayingCooldown) {
        const matchIdSet = new Set(merged.matches.map((m) => String(m.id)));
        const validPlayingIds = (merged.playingMatchIds ?? []).filter((id) => matchIdSet.has(id));
        setSelectedPlayingMatchIds(validPlayingIds);
        setPlayingUpdatedAt(merged.playingUpdatedAt ?? undefined);
      }
        },
        undefined,
        () => {
          removeGameFromList(effectiveGameId);
          syncGameListToFirebase({ removed: effectiveGameId, removedShareId: shareId });
          setSelectedGameId(null);
          setShareToast("만든이가 경기를 삭제했습니다.");
          setTimeout(() => setShareToast(null), 3000);
        }
      );
    });
    return () => {
      unsub?.();
    };
  }, [effectiveGameId, syncGameListToFirebase]);

  /** 공유 링크를 열면 내 목록에 넣는다. 자리가 있으면 점수가 난 뒤에도 명단에 나를 넣는다. */
  const processShareAndOpenDetail = useCallback(
    (share: string) => {
      const existingIds = loadGameList();
      const alreadyInListId = existingIds.find(
        (id) => loadGame(id).shareId === share || loadGame(id).importedFromShare === share
      );
      const uid = myInfo.uid ?? getCurrentUserUid();
      const openJoined = (localId: string, data: GameData) => {
        const wasOnRoster = Boolean(uid && (data.members ?? []).some((m) => m.linkedUid === uid));
        const signupNeedsTap = data.startMethod === "signup";
        const joined = signupNeedsTap
          ? data
          : joinSelfToGameData(data, {
              uid,
              name: myInfo.name,
              gender: myInfo.gender,
              grade: myInfo.grade,
            });
        const nowOnRoster = Boolean(uid && (joined.members ?? []).some((m) => m.linkedUid === uid));
        saveGame(localId, joined);
        enrollGameInMyList(localId);
        if (joined.shareId && nowOnRoster && !wasOnRoster) {
          uploadSharedGameIfNeeded(joined)
            .then((result) => applySharedWriteResult(result, joined, setLastFirestoreUploadBytes, setShareToast))
            .catch(() => {});
        }
        setNavView("record");
        setSelectedGameId(localId);
        router.replace("/?view=record", { scroll: false });
        const recorded = gameHasRecordedScore(data.matches);
        const hasDraw = (data.matches ?? []).length > 0;
        const mode = GAME_MODES.find((m) => m.id === data.gameMode) ?? GAME_MODES[0];
        if (uid && !wasOnRoster && !nowOnRoster) {
          if ((data.members ?? []).length >= (mode.maxPlayers ?? 12)) {
            setShareToast("경기 인원이 가득 차 명단에 넣지 않았습니다. 경기는 볼 수 있습니다.");
          }
          setTimeout(() => setShareToast(null), 4000);
        } else if (uid && !wasOnRoster && nowOnRoster && hasDraw) {
          setShareToast("명단에 넣었습니다. 대진에 들어가려면 연동된 사람이 대진을 다시 만들어야 합니다.");
          setTimeout(() => setShareToast(null), 4000);
        } else if (signupNeedsTap && !wasOnRoster && !recorded) {
          setShareToast("빈 자리를 눌러 참가하세요.");
          setTimeout(() => setShareToast(null), 3500);
        }
      };
      getSharedGame(share).then((remote) => {
        if (!remote) {
          if (alreadyInListId != null) {
            openJoined(alreadyInListId, loadGame(alreadyInListId));
            return;
          }
          setShareToast("경기를 찾지 못했습니다. 공유한 사람에게 링크를 다시 받아 주세요.");
          setTimeout(() => setShareToast(null), 4000);
          return;
        }
        const localId = alreadyInListId ?? createGameId();
        const local = alreadyInListId != null ? loadGame(alreadyInListId) : null;
        const base = local
          ? { ...mergeGameData(remote, local, uid), shareId: share }
          : { ...remote, playingMatchIds: remote.playingMatchIds ?? [], shareId: share };
        openJoined(localId, base);
      }).catch(() => {
        if (alreadyInListId != null) {
          openJoined(alreadyInListId, loadGame(alreadyInListId));
          return;
        }
        setShareToast("경기를 찾지 못했습니다. 네트워크를 확인하세요.");
        setTimeout(() => setShareToast(null), 4000);
      });
    },
    [router, enrollGameInMyList, myInfo.uid, myInfo.name, myInfo.gender, myInfo.grade]
  );

  /** 공유 링크(?share=...): 전화 로그인·프로필이 끝날 때까지 보관만. 인증을 건너뛰지 않음 */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const share = searchParams.get("share");
    if (!share) return;
    sessionStorage.setItem(PENDING_SHARE_KEY, share);
  }, [searchParams]);

  /** 경기 목록 탭에서 공유(shareId) 경기 카드를 Firestore 최신 데이터로 갱신 → 카드가 항상 최신으로 동기화 표시. 진입 시 1회 + 25초마다 갱신 */
  useEffect(() => {
    if (navView !== "record" || selectedGameId != null || typeof window === "undefined") return;
    const refresh = () => {
      const gameIds = loadGameList();
      const shared = gameIds
        .map((id) => ({ id, shareId: loadGame(id).shareId }))
        .filter((x): x is { id: string; shareId: string } => typeof x.shareId === "string" && x.shareId.length > 0);
      if (shared.length === 0) return;
      let done = 0;
      shared.forEach(({ id, shareId }) => {
        getSharedGame(shareId).then((data) => {
          if (data) {
            const uid = myInfo.uid ?? getCurrentUserUid();
            saveGame(id, mergeRemoteGame(id, data, shareId, uid));
          }
          done += 1;
          if (done === shared.length) setListRefreshKey((k) => k + 1);
        }).catch(() => {
          done += 1;
          if (done === shared.length) setListRefreshKey((k) => k + 1);
        });
      });
    };
    refresh();
    const interval = setInterval(refresh, 25000);
    return () => clearInterval(interval);
  }, [navView, selectedGameId]);

  /** 루트(/)에서 view=record 로 들어온 경우(공유 링크 등): 경기 목록 탭 표시 후 URL 정리. selectedGameId는 건드리지 않음(공유 링크로 상세 진입 시 유지) */
  useEffect(() => {
    if (typeof window === "undefined" || gameId != null) return;
    if (searchParams.get("view") !== "record") return;
    setNavView("record");
    router.replace("/", { scroll: false });
  }, [gameId, searchParams, router]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    sessionStorage.removeItem(LOGIN_GATE_KEY);
    localStorage.removeItem(PROFILE_UPLOADED_KEY);
  }, []);

  /** 탭 전환 시 sessionStorage에 저장 → 새로고침 시 해당 탭 유지 */
  useEffect(() => {
    if (typeof window === "undefined") return;
    sessionStorage.setItem("badminton_nav_view", navView);
  }, [navView]);

  /** 전화 인증된 Auth만 로그인으로 인정. 이메일만 있는 세션은 끊는다. */
  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;
    if (typeof window !== "undefined") {
      setHadPhoneLogin(localStorage.getItem(HAD_PHONE_LOGIN_KEY) === "1");
    }
    ensureFirebase().then(() => {
      if (cancelled) return;
      const auth = getAuthInstance();
      if (!auth) {
        setAuthReady(true);
        return;
      }
      unsub = onAuthStateChanged(auth, (user) => {
        setAuthReady(true);
        if (user && !user.phoneNumber) {
          firebaseSignOut(auth).catch(() => {});
          setAuthUid(null);
          setLoginGatePassed(false);
          setHasUploadedProfileAfterLogin(false);
          return;
        }
        const uid = user?.uid ?? null;
        const phone = user?.phoneNumber ?? undefined;
        setAuthUid(uid);
        const passed = Boolean(uid && phone);
        setLoginGatePassed(passed);
        if (passed && typeof window !== "undefined") {
          localStorage.setItem(HAD_PHONE_LOGIN_KEY, "1");
          setHadPhoneLogin(true);
        }
        if (!uid) {
          setHasUploadedProfileAfterLogin(false);
          setProfileCheckDone(false);
          const cleared = { ...DEFAULT_MYINFO };
          setMyInfo(cleared);
          saveMyInfo(cleared);
          return;
        }
        if (phone) {
          setMyInfo((prev) => {
            const next = { ...prev, uid, phoneNumber: phone };
            saveMyInfo(next);
            return next;
          });
        }
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);

  /** 로그인 시 이 계정 서버 프로필만 반영. 없으면 온보딩 */
  useEffect(() => {
    if (!authUid || !loginGatePassed) {
      if (!loginGatePassed) setProfileCheckDone(false);
      return;
    }
    setProfileCheckDone(false);
    const phone = getCurrentPhoneUser()?.phoneNumber;
    getRemoteProfile(authUid)
      .then((remote) => {
        if (remote) {
          const withUid: MyInfo = {
            ...DEFAULT_MYINFO,
            ...remote,
            uid: authUid,
            phoneNumber: phone ?? remote.phoneNumber,
          };
          if (!withUid.name) withUid.name = "";
          if (!withUid.gender) withUid.gender = "M";
          setMyInfo(withUid);
          saveMyInfo(withUid);
          setHasUploadedProfileAfterLogin(true);
        } else {
          setMyInfo((prev) => {
            const keepDraft = prev.uid === authUid && Boolean(prev.name?.trim() || prev.birthDate);
            const next: MyInfo = keepDraft
              ? { ...prev, uid: authUid, phoneNumber: phone ?? prev.phoneNumber }
              : { ...DEFAULT_MYINFO, uid: authUid, phoneNumber: phone };
            saveMyInfo(next);
            return next;
          });
          setHasUploadedProfileAfterLogin(false);
        }
      })
      .catch(() => {
        setHasUploadedProfileAfterLogin(false);
      })
      .finally(() => {
        setProfileCheckDone(true);
      });
  }, [authUid, loginGatePassed]);

  /** 프로필 필수 항목 유무 (동기화 후 사용자가 지워도 검사) */
  const hasRequiredProfileFields = (): boolean => {
    if (!myInfo.name?.trim()) return false;
    const g = myInfo.grade ?? "D";
    if (g !== "A" && g !== "B" && g !== "C" && g !== "D") return false;
    return true;
  };
  /** 업로드까지 했고, 현재 프로필에 필수 항목이 모두 있으면 완성 (아이콘 채움·경기 방식/목록 이용 가능) */
  const isProfileComplete = hasUploadedProfileAfterLogin && hasRequiredProfileFields();

  useEffect(() => {
    if (!loginGatePassed || !isProfileComplete || typeof window === "undefined") return;
    const pending = sessionStorage.getItem(PENDING_SHARE_KEY);
    if (!pending) return;
    sessionStorage.removeItem(PENDING_SHARE_KEY);
    processShareAndOpenDetail(pending);
  }, [loginGatePassed, isProfileComplete, processShareAndOpenDetail]);

  const navIndex = NAV_ORDER.indexOf(navView);

  useEffect(() => {
    if (selectedGameId == null) return;
    setFinishedRosterOpen(false);
    setDetailStep(detailStepForGame(loadGame(selectedGameId)));
  }, [selectedGameId]);

  /** 로그인 뒤 지금 할 경기가 있으면 그 경기를 연다. 공유 링크가 있으면 링크를 먼저 연다. */
  useEffect(() => {
    if (!loginGatePassed || !isProfileComplete || typeof window === "undefined") return;
    if (autoOpenedGameRef.current) return;
    if (sessionStorage.getItem(PENDING_SHARE_KEY)) return;
    if (selectedGameId != null) {
      autoOpenedGameRef.current = true;
      return;
    }
    const ids = loadGameList();
    if (ids.length === 0) return;
    autoOpenedGameRef.current = true;
    const currentId = pickCurrentActionGameId(ids, loadGame);
    if (!currentId) return;
    setNavView("record");
    setSelectedGameId(currentId);
  }, [loginGatePassed, isProfileComplete, selectedGameId, listRefreshKey]);

  /** 경기 목록 상세·프로필 수정 열림 시 캐러셀 스와이프 무시용 ref 동기화 */
  useEffect(() => {
    overlayOpenRef.current = !!(selectedGameId || profileEditOpen || profileEditClosing || showWithdrawConfirm);
  }, [selectedGameId, profileEditOpen, profileEditClosing, showWithdrawConfirm]);

  /** 현재 탭 섹션 새로고침 (당겨서 새로고침 시 호출) */
  const doSectionRefresh = useCallback(() => {
    if (navView === "setting") setSettingRefreshKey((k) => k + 1);
    else if (navView === "record") refreshListFromRemote();
    else if (navView === "myinfo" && authUid) {
      getRemoteProfile(authUid).then((remote) => {
        const withUid = { ...(remote ?? {}), uid: authUid } as MyInfo;
        if (!withUid.name) withUid.name = "";
        if (!withUid.gender) withUid.gender = "M";
        setMyInfo(withUid);
        saveMyInfo(withUid);
        setHasUploadedProfileAfterLogin(!!remote);
      });
    }
  }, [navView, authUid, refreshListFromRemote]);

  const PULL_THRESHOLD = 56;

  /** 당겨서 새로고침: 터치 시작 */
  const handleMainTouchStart = useCallback((e: React.TouchEvent) => {
    const el = mainRef.current;
    if (!el || e.touches.length === 0) return;
    pullRef.current = { startY: e.touches[0].clientY, startScrollTop: el.scrollTop, maxPull: 0 };
  }, []);

  /** 당겨서 새로고침: 터치 이동 (맨 위에서만 당긴 거리 누적) */
  const handleMainTouchMove = useCallback((e: React.TouchEvent) => {
    const el = mainRef.current;
    if (!el || e.touches.length === 0) return;
    const { startY, startScrollTop } = pullRef.current;
    if (startScrollTop > 2) return;
    if (el.scrollTop > 2) return;
    const dy = e.touches[0].clientY - startY;
    if (dy > 0) pullRef.current.maxPull = Math.max(pullRef.current.maxPull, dy);
  }, []);

  /** 당겨서 새로고침: 터치 종료 시 임계치 넘으면 섹션 새로고침 */
  const handleMainTouchEnd = useCallback(() => {
    if (pullRef.current.maxPull >= PULL_THRESHOLD) doSectionRefresh();
    pullRef.current = { startY: 0, startScrollTop: 0, maxPull: 0 };
  }, [doSectionRefresh]);

  /** 백키 처리: 하위 레벨이면 상위로, 최상위면 백그라운드 (ref로 최신 값 참조) */
  const backKeyStateRef = useRef({ selectedGameId, profileEditOpen, profileEditClosing, showRegenerateConfirm, showGameModeHelp, showRecordHelp, startMethodModeId, pasteModeId, formatIntroId });
  backKeyStateRef.current = { selectedGameId, profileEditOpen, profileEditClosing, showRegenerateConfirm, showGameModeHelp, showRecordHelp, startMethodModeId, pasteModeId, formatIntroId };

  useEffect(() => {
    if (typeof window === "undefined" || !loginGatePassed) return;
    const state = { app: "badminton-root" };
    history.pushState(state, "", window.location.href);
    const handlePop = () => {
      const s = backKeyStateRef.current;
      if (s.selectedGameId) {
        setSelectedGameId(null);
        setListMenuOpenId(null);
        history.pushState(state, "", window.location.href);
        return;
      }
      if (s.profileEditOpen || s.profileEditClosing) {
        setProfileEditClosing(true);
        setProfileEditOpen(false);
        setTimeout(() => setProfileEditClosing(false), 250);
        history.pushState(state, "", window.location.href);
        return;
      }
      if (s.showRegenerateConfirm) {
        setShowRegenerateConfirm(false);
        history.pushState(state, "", window.location.href);
        return;
      }
      if (s.showGameModeHelp) {
        setShowGameModeHelp(false);
        history.pushState(state, "", window.location.href);
        return;
      }
      if (s.showRecordHelp) {
        setShowRecordHelp(false);
        history.pushState(state, "", window.location.href);
        return;
      }
      if (s.pasteModeId) {
        setPasteModeId(null);
        history.pushState(state, "", window.location.href);
        return;
      }
      if (s.startMethodModeId) {
        setStartMethodModeId(null);
        history.pushState(state, "", window.location.href);
        return;
      }
      if (s.formatIntroId) {
        setFormatIntroId(null);
        history.pushState(state, "", window.location.href);
        return;
      }
      history.pushState(state, "", window.location.href);
      window.blur();
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, [loginGatePassed]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  /** 프로필을 Firestore에 업로드 (업로드 후에만 경기 방식·경기 목록 이용 가능) */
  const uploadProfileToFirestore = useCallback(async () => {
    const uid = getCurrentUserUid();
    if (!uid) return;
    const phone = getCurrentPhoneUser()?.phoneNumber ?? myInfo.phoneNumber;
    const toSave = { ...myInfo, uid, phoneNumber: phone };
    if (!myInfo.name?.trim()) {
      setLoginMessage("이름을 입력해 주세요.");
      setTimeout(() => setLoginMessage(null), 3000);
      return;
    }
    if (!phone) {
      setLoginMessage("전화번호 확인 후 저장해 주세요.");
      setTimeout(() => setLoginMessage(null), 3000);
      return;
    }
    const ok = await setRemoteProfile(uid, toSave);
    if (ok) {
      setMyInfo(toSave);
      saveMyInfo(toSave);
      setHasUploadedProfileAfterLogin(true);
      setLoginMessage("저장했습니다.");
      setTimeout(() => setLoginMessage(null), 3000);
    } else {
      setLoginMessage("저장에 실패했습니다.");
      setTimeout(() => setLoginMessage(null), 3000);
    }
  }, [myInfo]);

  const handleSignOut = useCallback(async () => {
    await signOutPhone();
    const cleared = { ...DEFAULT_MYINFO };
    setMyInfo(cleared);
    saveMyInfo(cleared);
    setHasUploadedProfileAfterLogin(false);
    setProfileCheckDone(false);
    setLoginGatePassed(false);
    setAuthUid(null);
    setPhoneStep("idle");
    setPhoneNumberInput("");
    setPhoneCodeInput("");
    setPhoneError("");
    phoneConfirmationResultRef.current = null;
  }, []);

  useEffect(() => {
    if (!mounted || effectiveGameId === null) return;
    const existing = loadGame(effectiveGameId);
    const membersToSave = hasSavedScore
      ? members
      : applyMyProfileToMembers(members, myProfileMemberId, myProfileForMembers);
    const payload = buildGameDataPayload(existing, {
      members: membersToSave,
      matches,
      gameName: isGameSummaryEditable ? (gameName && gameName.trim() ? gameName.trim() : undefined) : existing.gameName,
      gameMode: gameModeId,
      gameSettings: isGameSummaryEditable ? gameSettings : (existing.gameSettings ?? gameSettings),
      myProfileMemberId: myProfileMemberId ?? undefined,
      playingMatchIds: selectedPlayingMatchIds,
      playingUpdatedAt,
      startMethod: gameStartMethod,
      signupSlots,
      signupOpen,
      clubName: gameClubName || existing.clubName,
    });
    /** 로컬 저장 후, 공유 경기(shareId)면 Firestore 업로드. 빈 payload로 로컬/서버 덮어쓰기 방지(데이터 유실 방지). */
    const runSave = (id: string, data: GameData) => {
      const localBefore = loadGame(id);
      if (shouldSkipSharedGameUpload(data, localBefore)) return;
      saveGame(id, data);
      if (!skipNextFirestorePush.current) {
        uploadSharedGameIfNeeded(data)
          .then((result) => applySharedWriteResult(result, data, setLastFirestoreUploadBytes, setShareToast))
          .catch(() => {});
      } else {
        skipNextFirestorePush.current = false;
      }
    };
    saveDebounceRef.current = { id: effectiveGameId, payload };
    if (saveDebounceTimerRef.current) clearTimeout(saveDebounceTimerRef.current);
    saveDebounceTimerRef.current = setTimeout(() => {
      saveDebounceTimerRef.current = null;
      const pending = saveDebounceRef.current;
      if (pending) {
        runSave(pending.id, pending.payload);
        saveDebounceRef.current = null;
      }
    }, SAVE_DEBOUNCE_MS);
    return () => {
      if (saveDebounceTimerRef.current) {
        clearTimeout(saveDebounceTimerRef.current);
        saveDebounceTimerRef.current = null;
      }
      const pending = saveDebounceRef.current;
      if (pending && pending.id === effectiveGameId) {
        runSave(pending.id, pending.payload);
        saveDebounceRef.current = null;
      }
      if (firestorePushTimeoutRef.current) {
        clearTimeout(firestorePushTimeoutRef.current);
        firestorePushTimeoutRef.current = null;
      }
    };
  }, [effectiveGameId, members, matches, gameName, gameModeId, gameSettings, myProfileMemberId, selectedPlayingMatchIds, playingUpdatedAt, myInfo.name, myInfo.gender, myInfo.grade, mounted, isGameSummaryEditable, hasSavedScore, gameStartMethod, signupSlots, signupOpen, gameClubName]);


  /** 경기 생성 후 목록에 추가. 서버(sharedGames) 저장 성공 시에만 목록에 반영. 로그인·네트워크 필수. 오프라인 미지원. */
  const addGameToRecord = useCallback((modeId = gameModeId, startMethod: StartMethod = "court", pasteNames: string[] = []) => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setShareToast("네트워크가 필요합니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const creatorUid = myInfo.uid ?? getCurrentUserUid();
    if (!creatorUid || !isSyncAvailable()) {
      setShareToast("저장에 실패했습니다. 로그인 및 네트워크를 확인하세요.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const mode = GAME_MODES.find((m) => m.id === modeId);
    if (!mode || mode.ready !== true) {
      setShareToast("이 경기 방식은 준비 중입니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const names = pasteNames.map((n) => n.trim()).filter(Boolean).slice(0, mode.maxPlayers);
    if (startMethod === "paste" && names.length === 0) {
      setShareToast("붙여 넣은 명단에서 이름을 찾지 못했습니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    setGameModeId(mode.id);
    const id = createGameId();
    const defaultScore = mode.defaultScoreLimit ?? 21;
    const meName = myInfo.name.trim();
    const now = new Date();
    const slots = startMethod === "signup" ? Math.min(8, mode.maxPlayers) : mode.maxPlayers;
    const meGrade: Grade = myInfo.grade === "A" || myInfo.grade === "B" || myInfo.grade === "C" ? myInfo.grade : "D";
    const meMember: Member | null = meName
      ? {
          id: createId(),
          name: meName,
          gender: myInfo.gender === "F" ? "F" : "M",
          grade: meGrade,
          wins: 0,
          losses: 0,
          pointDiff: 0,
          linkedUid: creatorUid,
        }
      : null;
    const pastedMembers: Member[] = names.map((name) => ({
      id: createId(),
      name,
      gender: "M",
      grade: "D",
      wins: 0,
      losses: 0,
      pointDiff: 0,
    }));
    let startMembers: Member[] = [];
    let meId: string | null = null;
    if (startMethod === "paste") {
      startMembers = pastedMembers;
      if (meMember) {
        const mine = startMembers.findIndex((m) => m.name === meName);
        if (mine >= 0) {
          startMembers[mine] = { ...startMembers[mine], gender: meMember.gender, grade: meMember.grade, linkedUid: creatorUid };
          meId = startMembers[mine].id;
        } else if (startMembers.length < mode.maxPlayers) {
          startMembers = [meMember, ...startMembers];
          meId = meMember.id;
        }
      }
    } else if (meMember) {
      startMembers = [meMember];
      meId = meMember.id;
    }
    const payload: GameData = {
      members: startMembers,
      matches: [],
      gameName: startMethod === "signup" ? `${slots}명 ${mode.label} | ${now.getMonth() + 1}-${now.getDate()}` : undefined,
      gameMode: mode.id,
      gameSettings: {
        ...DEFAULT_GAME_SETTINGS,
        date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
        time: `${String(now.getHours()).padStart(2, "0")}:${now.getMinutes() < 30 ? "00" : "30"}`,
        scoreLimit: defaultScore,
      },
      myProfileMemberId: meId,
      createdAt: now.toISOString(),
      createdBy: meId,
      createdByName: meName || "-",
      createdByUid: creatorUid ?? null,
      startMethod,
      signupSlots: slots,
      signupOpen: startMethod === "signup",
      clubName: myInfo.clubName?.trim() || null,
    };
    addSharedGame(payload)
      .then((newId) => {
        if (newId) {
          saveGame(id, { ...payload, shareId: newId });
          addGameToList(id);
          bumpApplyGeneration();
          setLastFirestoreUploadBytes(getFirestorePayloadSize({ ...payload, shareId: newId }));
          syncGameListToFirebase({ added: id });
          setNavView("record");
          setSelectedGameId(id);
          setStartMethodModeId(null);
          setPasteModeId(null);
          setPasteText("");
          setShareToast(startMethod === "signup" ? "경기를 열었습니다. 빈 자리를 눌러 다른 사람이 참가합니다." : "경기를 만들었습니다. 친구를 넣거나 카톡으로 보내세요.");
          setTimeout(() => setShareToast(null), 3500);
        } else {
          setShareToast("저장에 실패했습니다. 네트워크를 확인하세요.");
          setTimeout(() => setShareToast(null), 3000);
        }
      })
      .catch(() => {
        setShareToast("저장에 실패했습니다. 네트워크를 확인하세요.");
        setTimeout(() => setShareToast(null), 3000);
      });
  }, [gameModeId, myInfo.name, myInfo.clubName, myInfo.uid, myInfo.gender, myInfo.grade, syncGameListToFirebase, bumpApplyGeneration]);

  const handleShareGame = useCallback(() => {
    if (effectiveGameId === null) return;
    const id = createGameId();
    const existing = loadGame(effectiveGameId);
    const creatorUid = myInfo.uid ?? getCurrentUserUid();
    saveGame(id, {
      members,
      matches,
      gameName: gameName && gameName.trim() ? gameName.trim() : undefined,
      gameMode: gameModeId,
      gameSettings,
      myProfileMemberId: myProfileMemberId ?? undefined,
      createdAt: existing.createdAt ?? undefined,
      createdBy: existing.createdBy ?? undefined,
      createdByName: existing.createdByName ?? undefined,
      createdByUid: existing.createdByUid ?? creatorUid ?? undefined,
    });
    router.push(`/game/${id}`);
  }, [effectiveGameId, members, matches, gameName, gameModeId, gameSettings, myProfileMemberId, router]);

  /** 목록 카드에서 해당 경기 삭제. 만든이만 Firestore 원본을 지운다. 참여자는 내 목록에서만 제거. */
  const handleDeleteCard = useCallback(async (gameId: string) => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setShareToast("네트워크가 필요합니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const data = loadGame(gameId);
    const uid = myInfo.uid ?? getCurrentUserUid();
    const isOwner = Boolean(uid && data.createdByUid && uid === data.createdByUid);
    if (data.shareId && isSyncAvailable() && isOwner) {
      const deleted = await deleteSharedGame(data.shareId);
      if (!deleted) {
        setShareToast("경기를 지우지 못했습니다. 네트워크를 확인하세요.");
        setTimeout(() => setShareToast(null), 3000);
        return;
      }
    } else if (data.shareId && isSyncAvailable() && uid) {
      try {
        await unlinkUidFromSharedGame(data.shareId, uid);
      } catch {
        setShareToast("이 경기에서 나가지 못했습니다. 네트워크를 확인하세요.");
        setTimeout(() => setShareToast(null), 3000);
        return;
      }
    }
    removeGameFromList(gameId);
    syncGameListToFirebase({ removed: gameId, removedShareId: data.shareId ?? undefined });
    setSelectedGameId(null);
    setListMenuOpenId(null);
  }, [syncGameListToFirebase, myInfo.uid]);

  /** 경기 목록 카드에서 공유: ensureFirebase()·getDb() 호출 후 Firestore sharedGames에 addDoc(신규) 또는 setDoc(기존), shareId 링크 복사. 오프라인 시 차단. */
  const handleShareCard = useCallback(async (targetGameId: string) => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setShareToast("네트워크가 필요합니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const data = loadGame(targetGameId);
    await ensureFirebase();
    const db = getDb();
    let shareParam: string | null = null;
    if (db) {
      if (data.shareId) {
        const payload = { ...data, shareId: data.shareId };
        const result = await uploadSharedGameIfNeeded(payload);
        if (result?.ok === true) {
          saveGame(targetGameId, payload);
          applySharedWriteResult(result, payload, setLastFirestoreUploadBytes, setShareToast);
          shareParam = data.shareId;
        }
      } else {
        const newId = await addSharedGame(data);
        if (newId) {
          const toSave = { ...data, shareId: newId };
          saveGame(targetGameId, toSave);
          shareParam = newId;
          setLastFirestoreUploadBytes(getFirestorePayloadSize(toSave));
        }
      }
    }
    if (!shareParam) {
      setShareToast("공유하려면 네트워크가 필요합니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const url = `${typeof window !== "undefined" ? window.location.origin : ""}/?share=${shareParam}`;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(
        () => {
          setShareToast(shareLinkCopiedMessage(data));
          setListMenuOpenId(null);
          setTimeout(() => setShareToast(null), 4500);
        },
        () => {
          setShareToast("복사에 실패했습니다.");
          setTimeout(() => setShareToast(null), 2500);
        }
      );
    } else {
      setShareToast(shareLinkCopiedMessage(data));
      setListMenuOpenId(null);
      setTimeout(() => setShareToast(null), 4500);
    }
  }, []);

  /** 경기 방식에서 선정한 로직으로만 경기 생성. 생성 직후 즉시 저장·공유 반영하여 첫 진입 시에도 경기 현황 유지. */
  const doMatch = useCallback(() => {
    if (effectiveGameId === null) return;
    if (!canManageGame) {
      setShareToast("대진은 계정 연동된 사람만 만들 수 있습니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const mode = GAME_MODES.find((m) => m.id === gameModeId);
    if (!mode || members.length < mode.minPlayers || members.length > mode.maxPlayers) {
      setShareToast(`인원은 ${mode?.minPlayers ?? 4}~${mode?.maxPlayers ?? 12}명이어야 합니다.`);
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const shuffled = [...members].sort(() => Math.random() - 0.5);
    const newMatches = hasSavedScore
      ? rebuildDrawKeepingScores(gameModeId, shuffled, matches)
      : generateMatchesByGameMode(gameModeId, shuffled);
    if (newMatches.length === 0) return;
    const inputs: Record<string, { s1: string; s2: string }> = {};
    for (const m of newMatches) {
      inputs[m.id] = {
        s1: m.score1 != null ? String(m.score1) : "",
        s2: m.score2 != null ? String(m.score2) : "",
      };
    }
    const membersReset = hasSavedScore
      ? recomputeMemberStatsFromMatches(members, newMatches)
      : members.map((m) => ({ ...m, wins: 0, losses: 0, pointDiff: 0 }));
    const membersToSave = applyMyProfileToMembers(membersReset, myProfileMemberId, myProfileForMembers);
    setMatches(newMatches);
    setScoreInputs(inputs);
    setSelectedPlayingMatchIds([]);
    const playAt = new Date().toISOString();
    setPlayingUpdatedAt(playAt);
    setMembers(membersReset);
    setRosterChangedSinceGenerate(false);
    matchGenerateDoneAtRef.current = Date.now();
    setDetailStep("score");

    const existing = loadGame(effectiveGameId);
    const payload = buildGameDataPayload(existing, {
      members: membersToSave,
      matches: newMatches,
      gameName: gameName && gameName.trim() ? gameName.trim() : undefined,
      gameMode: gameModeId,
      gameSettings,
      myProfileMemberId: myProfileMemberId ?? undefined,
      playingMatchIds: [],
      playingUpdatedAt: playAt,
    });
    saveGame(effectiveGameId, payload);
    uploadSharedGameIfNeeded(payload)
      .then((result) => applySharedWriteResult(result, payload, setLastFirestoreUploadBytes, setShareToast))
      .catch(() => {});
  }, [effectiveGameId, gameModeId, gameName, gameSettings, members, matches, myProfileMemberId, myInfo.name, myInfo.gender, myInfo.grade, canManageGame, hasSavedScore]);

  const scoreLimit = Math.max(1, gameSettings.scoreLimit || 21);
  const scoreCap = maxEnterableScore(scoreLimit);

  const saveResult = useCallback(
    (matchId: string) => {
      const input = scoreInputs[matchId];
      if (!input) return;
      if (input.s1.trim() === "" || input.s2.trim() === "") {
        setShareToast("양쪽 점수를 입력해 주세요.");
        setTimeout(() => setShareToast(null), 3000);
        return;
      }
      const s1 = parseInt(input.s1, 10);
      const s2 = parseInt(input.s2, 10);
      if (Number.isNaN(s1) || Number.isNaN(s2) || s1 < 0 || s2 < 0) return;
      if (s1 === 0 && s2 === 0) {
        setShareToast("0-0은 저장하지 않습니다. 점수를 입력해 주세요.");
        setTimeout(() => setShareToast(null), 3000);
        return;
      }
      const scoreError = matchScoreSaveError(s1, s2, scoreLimit);
      if (scoreError) {
        setShareToast(scoreError);
        setTimeout(() => setShareToast(null), 3000);
        return;
      }
      if (effectiveGameId === null) return;
      if (!isOnRoster) {
        setShareToast("명단에 있어야 점수를 기록할 수 있습니다.");
        setTimeout(() => setShareToast(null), 3000);
        return;
      }
      const existing = loadGame(effectiveGameId);
      const baseMatches = existing.matches ?? matches;
      const match = baseMatches.find((m) => m.id === matchId);
      if (!match) return;
      if (!matchPlayersOnRoster(match, existing.members ?? members)) {
        setShareToast("이 경기의 사람이 명단에 없습니다. 대진을 다시 만든 뒤에 점수를 기록할 수 있습니다.");
        setTimeout(() => setShareToast(null), 3000);
        return;
      }

      saveResultCooldownUntilRef.current = Date.now() + 3000;
      const now = new Date().toISOString();
      const savedByName = myInfo.name?.trim() || null;
      const record = { at: now, by: myProfileMemberId ?? "", savedByName };

      /* 연타 저장 시 state가 아직 갱신 전일 수 있으므로, 로컬에 마지막 저장된 matches 기준으로 이 매치만 반영 */
      const nextMatches = baseMatches.map((m) =>
        m.id === matchId
          ? {
              ...m,
              score1: s1,
              score2: s2,
              savedAt: now,
              savedBy: myProfileMemberId ?? null,
              savedHistory: [...(m.savedHistory ?? []), record],
            }
          : m
      );
      const nextMembers = recomputeMemberStatsFromMatches(existing.members ?? members, nextMatches);
      setMatches(nextMatches);
      setMembers((prev) => recomputeMemberStatsFromMatches(prev, nextMatches));
      setSelectedPlayingMatchIds((prev) => prev.filter((id) => id !== matchId));
      setPlayingUpdatedAt(now);
      setScoreInputs((prev) => ({ ...prev, [matchId]: { s1: String(s1), s2: String(s2) } }));
      setEditingScoreMatchId(null);
      const remainingAfterSave = nextMatches.filter((m) => !isFinishedScore(m));
      if (remainingAfterSave.length === 0 && !rosterOutOfSyncWithDraw(existing.members ?? members, nextMatches)) {
        setDetailStep("result");
      } else {
        const nextMatch = remainingAfterSave.find((m) => matchPlayersOnRoster(m, existing.members ?? members));
        if (nextMatch) {
          requestAnimationFrame(() => {
            document.getElementById(`match-${nextMatch.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
          });
        }
      }

      const membersToSave = hasSavedScore
        ? nextMembers
        : applyMyProfileToMembers(nextMembers, myProfileMemberId, myProfileForMembers);
      const payload = buildGameDataPayload(existing, {
        members: membersToSave,
        matches: nextMatches,
        gameName: gameName && gameName.trim() ? gameName.trim() : undefined,
        gameMode: gameModeId,
        gameSettings,
        myProfileMemberId: myProfileMemberId ?? undefined,
        playingMatchIds: (existing.playingMatchIds ?? selectedPlayingMatchIds).filter((id) => id !== matchId),
        playingUpdatedAt: now,
      });
      saveGame(effectiveGameId, payload);
      if (saveResultFirestoreTimerRef.current) clearTimeout(saveResultFirestoreTimerRef.current);
      const gameIdToUpload = effectiveGameId;
      saveResultFirestoreTimerRef.current = setTimeout(() => {
        saveResultFirestoreTimerRef.current = null;
        const data = loadGame(gameIdToUpload);
        uploadSharedGameIfNeeded(data)
          .then((result) => applySharedWriteResult(result, data, setLastFirestoreUploadBytes, setShareToast))
          .catch(() => {});
      }, SAVE_RESULT_FIRESTORE_DEBOUNCE_MS);
    },
    [matches, scoreInputs, scoreLimit, myProfileMemberId, myInfo.name, myInfo.gender, myInfo.grade, effectiveGameId, gameName, gameModeId, gameSettings, members, selectedPlayingMatchIds, isOnRoster, hasSavedScore]
  );

  const updateScoreInput = useCallback((matchId: string, side: "s1" | "s2", value: string) => {
    setScoreInputs((prev) => ({
      ...prev,
      [matchId]: { ...prev[matchId], [side]: value },
    }));
  }, []);

  const addMember = useCallback((name: string, gender: "M" | "F", grade: Grade) => {
    if (!canManageGame) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const modeMax = GAME_MODES.find((m) => m.id === gameModeId)?.maxPlayers ?? 12;
    const max = gameStartMethod === "signup" ? Math.min(signupSlots, modeMax) : modeMax;
    if (members.length >= max) return;
    if (members.some((m) => m.name === trimmed)) return;
    rosterEditCooldownUntilRef.current = Date.now() + 1500;
    const newId = createId();
    const newMember: Member = { id: newId, name: trimmed, gender, grade, wins: 0, losses: 0, pointDiff: 0 };
    const nextMembers = [...members, newMember];
    setMembers(() => nextMembers);
    setRosterChangedSinceGenerate(true);
    if (effectiveGameId === null) return;
    const existing = loadGame(effectiveGameId);
    const membersToSave = applyMyProfileToMembers(nextMembers, myProfileMemberId, myProfileForMembers);
    const payload = buildGameDataPayload(existing, {
      members: membersToSave,
      matches,
      gameName: gameName && gameName.trim() ? gameName.trim() : undefined,
      gameMode: gameModeId,
      gameSettings,
      myProfileMemberId: myProfileMemberId ?? undefined,
      playingMatchIds: selectedPlayingMatchIds,
    });
    saveGame(effectiveGameId, payload);
    /* Firestore 업로드는 디바운스 runSave에서 일괄 처리 */
  }, [gameModeId, members, effectiveGameId, myProfileMemberId, myInfo.name, myInfo.gender, myInfo.grade, gameName, gameModeId, gameSettings, matches, selectedPlayingMatchIds, canManageGame, gameStartMethod, signupSlots]);

  const addFriendsToRoster = useCallback((picked: FriendPerson[]) => {
    if (!canManageGame) return;
    const modeMax = GAME_MODES.find((m) => m.id === gameModeId)?.maxPlayers ?? 12;
    const max = gameStartMethod === "signup" ? Math.min(signupSlots, modeMax) : modeMax;
    const nextMembers = [...members];
    for (const person of picked) {
      const name = person.name.trim();
      if (!name || nextMembers.length >= max || nextMembers.some((m) => m.name === name)) continue;
      nextMembers.push({
        id: createId(),
        name,
        gender: person.gender,
        grade: person.grade,
        wins: 0,
        losses: 0,
        pointDiff: 0,
      });
    }
    if (nextMembers.length === members.length) return;
    rosterEditCooldownUntilRef.current = Date.now() + 1500;
    setMembers(nextMembers);
    setRosterChangedSinceGenerate(true);
    if (effectiveGameId === null) return;
    const existing = loadGame(effectiveGameId);
    const membersToSave = applyMyProfileToMembers(nextMembers, myProfileMemberId, myProfileForMembers);
    const payload = buildGameDataPayload(existing, {
      members: membersToSave,
      matches,
      gameName: gameName && gameName.trim() ? gameName.trim() : undefined,
      gameMode: gameModeId,
      gameSettings,
      myProfileMemberId: myProfileMemberId ?? undefined,
      playingMatchIds: selectedPlayingMatchIds,
      startMethod: gameStartMethod,
      signupSlots,
      signupOpen,
      clubName: gameClubName || existing.clubName,
    });
    saveGame(effectiveGameId, payload);
  }, [canManageGame, gameModeId, gameStartMethod, signupSlots, signupOpen, members, effectiveGameId, myProfileMemberId, myProfileForMembers, gameName, gameSettings, matches, selectedPlayingMatchIds, gameClubName]);

  /** 프로필로 나 추가 시 사용: 나의 프로필에 내포된 UID로 연동(linkedUid) 멤버 추가 후 '나'로 설정 */
  const addMemberAsMe = useCallback((name: string, gender: "M" | "F", grade: Grade) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const uid = myInfo.uid ?? getCurrentUserUid();
    const modeMax = GAME_MODES.find((m) => m.id === gameModeId)?.maxPlayers ?? 12;
    const max = gameStartMethod === "signup" ? Math.min(signupSlots, modeMax) : modeMax;
    if (members.length >= max) return;
    if (gameStartMethod === "signup" && !signupOpen) return;
    rosterEditCooldownUntilRef.current = Date.now() + 1500;
    const newId = createId();
    const newMember: Member = { id: newId, name: trimmed, gender, grade, wins: 0, losses: 0, pointDiff: 0, linkedUid: uid ?? undefined };
    const nextMembers = [...members, newMember];
    setMembers(() => nextMembers);
    setMyProfileMemberId(newId);
    setRosterChangedSinceGenerate(true);
    if (effectiveGameId === null) return;
    const existing = loadGame(effectiveGameId);
    const membersToSave = applyMyProfileToMembers(nextMembers, newId, myProfileForMembers);
    const payload = buildGameDataPayload(existing, {
      members: membersToSave,
      matches,
      gameName: gameName && gameName.trim() ? gameName.trim() : undefined,
      gameMode: gameModeId,
      gameSettings,
      myProfileMemberId: newId,
      playingMatchIds: selectedPlayingMatchIds,
    });
    saveGame(effectiveGameId, payload);
    /* Firestore 업로드는 디바운스 runSave에서 일괄 처리 */
  }, [gameModeId, myInfo.uid, members, effectiveGameId, myInfo.name, myInfo.gender, myInfo.grade, gameName, gameModeId, gameSettings, matches, selectedPlayingMatchIds, gameStartMethod, signupSlots, signupOpen]);

  const removeMember = useCallback((id: string) => {
    const uid = myInfo.uid ?? getCurrentUserUid();
    const target = members.find((m) => m.id === id);
    const isSelf = Boolean(uid && target?.linkedUid && target.linkedUid === uid);
    if (!canManageGame && !isSelf) return;
    rosterEditCooldownUntilRef.current = Date.now() + 1500;
    const nextMembers = members.filter((m) => m.id !== id);
    setMembers(() => nextMembers);
    setRosterChangedSinceGenerate(true);
    if (myProfileMemberId === id) setMyProfileMemberId(null);
    if (effectiveGameId === null) return;
    const existing = loadGame(effectiveGameId);
    const membersToSave = applyMyProfileToMembers(nextMembers, myProfileMemberId !== id ? myProfileMemberId : null, myProfileForMembers);
    const payload = buildGameDataPayload(existing, {
      members: membersToSave,
      matches,
      gameName: gameName && gameName.trim() ? gameName.trim() : undefined,
      gameMode: gameModeId,
      gameSettings,
      myProfileMemberId: myProfileMemberId === id ? undefined : myProfileMemberId ?? undefined,
      playingMatchIds: selectedPlayingMatchIds,
    });
    saveGame(effectiveGameId, payload);
    /* Firestore 업로드는 디바운스 runSave에서 일괄 처리 */
  }, [members, effectiveGameId, myProfileMemberId, myInfo.name, myInfo.gender, myInfo.grade, myInfo.uid, gameName, gameModeId, gameSettings, matches, selectedPlayingMatchIds, canManageGame]);

  /** 경기 결과 = 경기 현황(matches)만으로 산출 */
  const ranking = useMemo(
    () => buildRankingFromMatchesOnly(matches, GRADE_ORDER),
    [matches]
  );

  /** 매치에서 4명의 선수 id 추출 (공통 로직) */
  const getMatchPlayerIds = (match: Match): string[] => {
    const p1 = match.team1?.players?.[0]?.id;
    const p2 = match.team1?.players?.[1]?.id;
    const p3 = match.team2?.players?.[0]?.id;
    const p4 = match.team2?.players?.[1]?.id;
    return [p1, p2, p3, p4].filter((x): x is string => x != null && x !== "").map((x) => String(x));
  };

  /** 진행중으로 선택된 매치들 (id 문자열로 통일). 종료된 경기는 진행에서 제외 → 실제 코트에서 겨루는 경기만 */
  const playingMatchIdsSet = useMemo(
    () => new Set(selectedPlayingMatchIds.map((id) => String(id))),
    [selectedPlayingMatchIds]
  );
  const playingMatches = useMemo(
    () =>
      matches.filter(
        (m) => playingMatchIdsSet.has(String(m.id)) && !isFinishedScore(m)
      ),
    [matches, playingMatchIdsSet]
  );

  /** 진행 표식된 경기에만 참가한 선수 id = 지금 코트에서 경기 중인 인원. 나머지 = 쉬는 인원. */
  const playingIds = useMemo(() => {
    const s = new Set<string>();
    for (const pm of playingMatches) {
      for (const id of getMatchPlayerIds(pm)) s.add(String(id));
    }
    return s;
  }, [playingMatches]);

  /** 쉬는 인원 id 집합 (진행 외 전원 = 종료한 사람 포함 모두 쉬는 중) */
  const restingIds = useMemo(
    () => new Set(members.map((m) => String(m.id)).filter((id) => !playingIds.has(id))),
    [members, playingIds]
  );
  const waitingMembers = useMemo(
    () => members.filter((m) => !playingIds.has(String(m.id))),
    [members, playingIds]
  );

  /**
   * 가능 = 바로 시작할 수 있는 경기.
   * - 진행 중인 경기가 하나도 없으면 → 종료 이외의 모든 경기를 가능으로 표시.
   * - 진행 중인 경기가 있으면 → 4명 모두 진행 외 인원인 경기만 가능.
   * 진행 중 = 선택됐고 아직 미종료인 경기만 (종료된 경기는 진행에서 제외).
   */
  const hasPlayingInList = useMemo(
    () =>
      selectedPlayingMatchIds.some((id) => {
        const m = matches.find((x) => String(x.id) === String(id));
        return m != null && !isFinishedScore(m);
      }),
    [selectedPlayingMatchIds, matches]
  );
  const noPlayingSelected = !hasPlayingInList;
  const playableMatches = useMemo(
    () =>
      matches.filter((m) => {
        const isFinished = isFinishedScore(m);
        if (isFinished) return false;
        if (playingMatchIdsSet.has(String(m.id))) return false;
        if (noPlayingSelected) return true; // 진행 없음 → 종료 이외 전부 가능
        const ids = getMatchPlayerIds(m);
        return ids.length === 4 && ids.every((id) => restingIds.has(String(id)));
      }),
    [matches, playingMatchIdsSet, noPlayingSelected, restingIds]
  );
  const canStartNext = playableMatches.length > 0;
  /** 가능한 경기 id 집합 (표식 반영용, id 문자열 통일) */
  const playableMatchIdsSet = useMemo(
    () => new Set(playableMatches.map((m) => String(m.id))),
    [playableMatches]
  );

  /**
   * 진행 토글: 한 사람은 한 경기에만 진행으로 있을 수 있음 (중복 불가).
   * 새로 진행에 넣을 때, 이미 진행인 경기 중 이 경기와 선수가 겹치면 해당 경기는 진행에서 제거.
   */
  const togglePlayingMatch = (matchId: string) => {
    if (!isOnRoster) {
      setShareToast("명단에 있어야 진행을 바꿀 수 있습니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const match = matches.find((m) => m.id === matchId);
    if (!match) return;
    if (!matchPlayersOnRoster(match, members)) {
      setShareToast("이 경기의 사람이 명단에 없습니다. 대진을 다시 만든 뒤에 진행을 바꿀 수 있습니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    playingSelectionCooldownUntilRef.current = Date.now() + 2000;
    setPlayingUpdatedAt(new Date().toISOString());
    const thisPlayerIds = new Set(getMatchPlayerIds(match));

    setSelectedPlayingMatchIds((prev) => {
      if (prev.includes(matchId)) {
        return prev.filter((id) => id !== matchId);
      }
      // 추가 시: 이 경기와 선수가 겹치는 진행 경기는 모두 제거 후 이 경기만 추가
      const noOverlap = prev.filter((id) => {
        const other = matches.find((m) => m.id === id);
        if (!other) return false;
        const otherIds = getMatchPlayerIds(other);
        const overlap = otherIds.some((pid) => thisPlayerIds.has(pid));
        return !overlap;
      });
      return [...noOverlap, matchId];
    });
  };

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  if (!mounted || !authReady) {
    return (
      <div className="min-h-screen bg-[#f3f6fb] flex items-center justify-center">
        <div className="text-[#6e6e73] text-base font-medium">들어가는 중...</div>
      </div>
    );
  }

  if (!loginGatePassed) {
    return (
      <div className="h-dvh overflow-auto bg-[#f3f6fb] text-[#1d1d1f] flex flex-col items-center justify-center px-4 py-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
        <div className="w-full max-w-sm flex flex-col items-center gap-4">
          <ShuttlecockIcon size={128} className="text-[#1d1d1f]" />
          <div className="text-center space-y-2">
            <p aria-label="배드민턴 경기이사" className="keep-line relative pt-10 text-5xl font-bold text-[#1d1d1f] tracking-tight">
              <span className="relative inline-block">
                <WhistleIcon className="pointer-events-none absolute bottom-[calc(100%+0.08em)] left-1/2 block h-[0.92em] w-auto max-w-none -translate-x-1/2" />
                배
              </span>
              드민턴 경기이사
            </p>
            <h1 className="keep-line mt-8 text-3xl font-bold text-[#1d1d1f] tracking-tight">{hadPhoneLogin ? "로그인" : "계정 만들기"}</h1>
            <p className="text-lg text-slate-600 leading-snug">전화번호를 넣으세요.</p>
            <p className="text-lg text-slate-600 leading-snug">{hadPhoneLogin ? "인증문자를 받아 들어갑니다." : "처음이면 이름을 정합니다."}</p>
          </div>
          <div className="w-full space-y-1">
            <div className="space-y-1">
                  <p className="text-base text-slate-600 font-medium">전화번호</p>
                  {phoneStep === "idle" && (
                    <>
                      <input
                        type="tel"
                        value={phoneNumberInput}
                        onChange={(e) => {
                          setPhoneNumberInput(e.target.value);
                          setPhoneError("");
                        }}
                        placeholder="010-1234-5678"
                        className="w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-white text-lg focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3]"
                        aria-label="전화번호"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const trimmed = phoneNumberInput.replace(/\s/g, "").trim();
                          if (!trimmed || trimmed.replace(/\D/g, "").length < 10) {
                            setPhoneError("올바른 전화번호를 입력해 주세요.");
                            return;
                          }
                          setPhoneError("");
                          setPhoneStep("sending");
                          try {
                            await ensureFirebase();
                            const result = await startPhoneAuth(trimmed);
                            phoneConfirmationResultRef.current = result;
                            setPhoneStep("code");
                            setPhoneCodeInput("");
                          } catch (e: unknown) {
                            let msg = "인증문자 전송에 실패했습니다.";
                            const code = e && typeof e === "object" && "code" in e ? (e as { code: string }).code : "";
                            if (code === "auth/configuration-not-found") {
                              msg = "Firebase 콘솔에서 전화번호 로그인을 켜주세요. Authentication → Sign-in method → 전화번호 사용 설정, 그리고 허용 도메인에 이 사이트 주소를 추가해 주세요.";
                            } else if (code === "auth/billing-not-enabled") {
                              msg = "전화번호 로그인은 Firebase Blaze 요금제에서만 사용할 수 있습니다. Firebase 콘솔 → 프로젝트 설정 → 사용량 및 결제 → Blaze로 업그레이드 후 다시 시도해 주세요.";
                            } else if (e instanceof Error) {
                              msg = e.message;
                            }
                            setPhoneError(msg);
                            setPhoneStep("idle");
                          }
                        }}
                        className="keep-line w-full min-h-12 py-3 rounded-2xl text-lg font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition-colors btn-tap"
                      >
                        인증문자 보내기
                      </button>
                    </>
                  )}
                  {phoneStep === "sending" && (
                    <p className="text-center text-base text-slate-500 py-2">전송 중...</p>
                  )}
                  {phoneStep === "code" && (
                    <>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={phoneCodeInput}
                        onChange={(e) => {
                          setPhoneCodeInput(e.target.value.replace(/\D/g, "").slice(0, 6));
                          setPhoneError("");
                        }}
                        placeholder="인증번호 6자리"
                        className="w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-white text-lg font-numeric focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3]"
                        aria-label="인증번호"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            phoneConfirmationResultRef.current = null;
                            setPhoneStep("idle");
                            setPhoneCodeInput("");
                            setPhoneError("");
                          }}
                          className="flex-1 min-h-12 py-3 rounded-2xl text-lg font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors btn-tap"
                        >
                          취소
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const code = phoneCodeInput.trim();
                            if (code.length !== 6) {
                              setPhoneError("인증번호 6자리를 입력해 주세요.");
                              return;
                            }
                            const conf = phoneConfirmationResultRef.current;
                            if (!conf) {
                              setPhoneError("인증을 다시 시도해 주세요.");
                              return;
                            }
                            setPhoneError("");
                            setPhoneStep("sending");
                            try {
                              const { phoneNumber } = await confirmPhoneCode(conf, code);
                              const uid = getCurrentUserUid();
                              const nextInfo = { ...DEFAULT_MYINFO, ...myInfo, phoneNumber, uid: uid ?? undefined };
                              setMyInfo(nextInfo);
                              saveMyInfo(nextInfo);
                              setPhoneStep("idle");
                            } catch (e) {
                              const msg = e instanceof Error ? e.message : "인증에 실패했습니다.";
                              setPhoneError(msg);
                              setPhoneStep("code");
                            }
                          }}
                          className="flex-1 min-h-12 py-3 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] transition-colors btn-tap"
                        >
                          인증 완료
                        </button>
                      </div>
                    </>
                  )}
                  {phoneError && (
                    <p className="text-base text-amber-600" role="alert">
                      {phoneError}
                    </p>
                  )}
                </div>

            <p className="text-center pt-1">
              <a
                href="/privacy.html"
                className="text-base text-slate-500 underline hover:text-slate-700"
              >
                개인정보 처리방침
              </a>
            </p>
            <p className="text-center text-base text-slate-500">이 사이트는 reCAPTCHA로 보호됩니다.</p>
          </div>
        </div>
      </div>
    );
  }

  if (!profileCheckDone) {
    return (
      <div className="min-h-screen bg-[#f3f6fb] flex items-center justify-center">
        <div className="text-[#6e6e73] text-base font-medium">로딩 중...</div>
      </div>
    );
  }

  if (!isProfileComplete) {
    return (
      <div className="h-dvh overflow-auto bg-[#f3f6fb] text-[#1d1d1f] flex flex-col items-center justify-center px-4 py-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
        <div className="w-full max-w-sm flex flex-col items-center gap-4">
          <div className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-3xl bg-[#0071e3] text-white">
            <UserRound size={34} strokeWidth={2.25} aria-hidden />
          </div>
          <div className="text-center space-y-1">
            <h1 className="keep-line text-3xl font-bold text-[#1d1d1f] tracking-tight">나를 꾸미기</h1>
            <p className="text-lg text-slate-600 leading-snug">이름만 있으면 시작합니다.</p>
            <p className="text-lg text-slate-600 leading-snug">사진과 클럽은 나중에 바꿔도 됩니다.</p>
          </div>
          <div className="w-full space-y-1">
            <ProfileDecorateForm
              info={myInfo}
              phoneLabel={myInfo.phoneNumber ?? getCurrentPhoneUser()?.phoneNumber ?? ""}
              onChange={(next) => {
                setMyInfo(next);
                saveMyInfo(next);
              }}
              onError={(message) => {
                setLoginMessage(message);
                setTimeout(() => setLoginMessage(null), 3000);
              }}
            />
            <button
              type="button"
              onClick={uploadProfileToFirestore}
              className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] transition-colors btn-tap"
            >
              이 모습으로 시작
            </button>
            {loginMessage && (
              <p className="text-base text-slate-600 text-center">{loginMessage}</p>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full min-h-12 py-3 rounded-2xl text-lg font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors btn-tap"
            >
              다른 번호로
            </button>
            <p className="text-center pt-2">
              <a
                href="/privacy.html"
                className="text-base text-slate-500 underline hover:text-slate-700"
              >
                개인정보 처리방침
              </a>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell h-dvh overflow-hidden bg-[var(--background)] text-[#1d1d1f] max-w-md mx-auto flex flex-col">
      {!isOnline && (
        <div className="bg-amber-500 text-white text-center text-base py-0.5 px-3" role="alert">
          오프라인입니다. 네트워크가 필요합니다.
        </div>
      )}
      {/* 헤더 - 흰 카드 + 아주 연한 파란 톤 */}
      <header className="shrink-0 z-20 bg-white border-b border-[#d7e0ec] pt-[env(safe-area-inset-top)]">
        <div className="flex items-center justify-between gap-3 px-3 py-2">
          <h1 className="keep-line text-xl font-semibold tracking-tight text-[#1d1d1f] flex items-center gap-2">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0071e3] text-white">
              <LayoutGrid size={22} strokeWidth={2.25} aria-hidden />
            </span>
            배드민턴
          </h1>
          {(navView === "setting" || navView === "record") && (
            <button
              type="button"
              onClick={() => (navView === "setting" ? setShowGameModeHelp(true) : setShowRecordHelp(true))}
              className="icon-btn keep-line inline-flex items-center gap-1 min-h-11 px-3 rounded-xl bg-[#e8eef6] text-slate-700 hover:bg-[#dce6f2] text-base font-medium transition-colors"
              aria-label="도움말"
            >
              <CircleHelp size={22} strokeWidth={2.25} aria-hidden />
              도움
            </button>
          )}
        </div>
      </header>

      {/* 경기 방식 도움말 팝업 */}
      {showGameModeHelp && (
        <>
          <div className="fixed inset-0 z-30 bg-black/20" aria-hidden onClick={() => setShowGameModeHelp(false)} />
          <div
            className="fixed left-1/2 top-1/2 z-40 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white p-2 shadow-[0_12px_32px_rgba(47,91,160,0.16)] border border-[#e8eef6]"
            onTouchStart={(e) => { overlayTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              const dy = e.changedTouches[0].clientY - overlayTouchStartRef.current.y;
              const dx = e.changedTouches[0].clientX - overlayTouchStartRef.current.x;
              if (dy > 50 && Math.abs(dy) > Math.abs(dx)) setShowGameModeHelp(false);
            }}
          >
            <p className="text-base text-slate-700 leading-tight">
              경기를 고른 뒤 사람 모으는 방법을 고르면 경기가 열립니다. 나는 이미 들어가 있으니, 친구를 넣거나 카톡으로 보내세요. 4명이 되면 대진을 만듭니다. 와이파이 표식은 전화번호로 연동된 사람입니다. 점수는 연동된 사람만 적습니다.
            </p>
            <button
              type="button"
              onClick={() => setShowGameModeHelp(false)}
              className="mt-1 w-full py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
            >
              닫기
            </button>
          </div>
        </>
      )}

      {/* 경기 목록 도움말 팝업 */}
      {showRecordHelp && (
        <>
          <div className="fixed inset-0 z-30 bg-black/20" aria-hidden onClick={() => setShowRecordHelp(false)} />
          <div
            className="fixed left-1/2 top-1/2 z-40 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white p-2 shadow-[0_12px_32px_rgba(47,91,160,0.16)] border border-[#e8eef6]"
            onTouchStart={(e) => { overlayTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              const dy = e.changedTouches[0].clientY - overlayTouchStartRef.current.y;
              const dx = e.changedTouches[0].clientX - overlayTouchStartRef.current.x;
              if (dy > 50 && Math.abs(dy) > Math.abs(dx)) setShowRecordHelp(false);
            }}
          >
            <p className="text-base text-slate-700 leading-tight">
              내 경기에서 카드를 누르면 이어서 할 수 있습니다. 링크를 받은 사람은 바로 경기로 들어가고, 자리가 있으면 명단에도 들어갑니다. 점수가 난 뒤에도 연동된 사람이 명단과 대진을 관리합니다.
            </p>
            <p className="mt-0.5 text-base text-slate-500 leading-tight">
              와이파이 표식은 계정 연동입니다. 남은 경기가 0이면 순위가 확정되고, 성적 화면을 찍어 보내면 됩니다. 만든이가 경기를 삭제하면 다른 사람 목록에서도 사라집니다. 참여자가 빼기를 누르면 그 경기에서 나갑니다.
            </p>
            <button
              type="button"
              onClick={() => setShowRecordHelp(false)}
              className="mt-1 w-full py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
            >
              닫기
            </button>
          </div>
        </>
      )}

      {showWithdrawConfirm && (
        <>
          <div
            className="fixed inset-0 z-30 bg-black/20"
            aria-hidden
            onClick={() => {
              if (withdrawStep === "sending" || withdrawStep === "verifying") return;
              setShowWithdrawConfirm(false);
              setWithdrawStep("ask");
              setWithdrawCodeInput("");
              setWithdrawError("");
              withdrawConfirmationRef.current = null;
            }}
          />
          <div
            className="fixed left-1/2 top-1/2 z-40 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white p-2 shadow-[0_12px_32px_rgba(47,91,160,0.16)] border border-[#e8eef6]"
            onTouchStart={(e) => { overlayTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              if (withdrawStep === "sending" || withdrawStep === "verifying") return;
              const dy = e.changedTouches[0].clientY - overlayTouchStartRef.current.y;
              const dx = e.changedTouches[0].clientX - overlayTouchStartRef.current.x;
              if (dy > 50 && Math.abs(dy) > Math.abs(dx)) {
                setShowWithdrawConfirm(false);
                setWithdrawStep("ask");
                setWithdrawCodeInput("");
                setWithdrawError("");
                withdrawConfirmationRef.current = null;
              }
            }}
          >
            {withdrawStep === "ask" || withdrawStep === "sending" ? (
              <>
                <p className="text-base text-slate-800 font-medium">계정을 탈퇴할까요?</p>
                <p className="mt-0.5 text-base text-slate-500 leading-tight">
                  프로필, 경기 목록, 내가 만든 공유 경기가 삭제됩니다. 참여만 한 경기의 원본은 남습니다. 확인하면 로그인한 전화번호로 인증번호를 다시 보냅니다.
                </p>
                {withdrawStep === "sending" ? (
                  <p className="mt-2 text-center text-base text-slate-500 py-2">인증번호 보내는 중...</p>
                ) : (
                  <div className="mt-1 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowWithdrawConfirm(false);
                        setWithdrawStep("ask");
                        setWithdrawCodeInput("");
                        setWithdrawError("");
                        withdrawConfirmationRef.current = null;
                      }}
                      className="flex-1 py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setWithdrawError("");
                        setWithdrawStep("sending");
                        try {
                          await ensureFirebase();
                          const result = await startPhoneReauth();
                          withdrawConfirmationRef.current = result;
                          setWithdrawCodeInput("");
                          setWithdrawStep("code");
                        } catch (e: unknown) {
                          const code = e && typeof e === "object" && "code" in e ? (e as { code: string }).code : "";
                          let msg = e instanceof Error ? e.message : "인증문자 전송에 실패했습니다.";
                          if (code === "auth/too-many-requests") msg = "잠시 뒤에 다시 받아 주세요.";
                          setWithdrawError(msg);
                          setWithdrawStep("ask");
                        }
                      }}
                      className="flex-1 py-1 rounded-xl text-base font-medium bg-red-600 text-white hover:bg-red-700 transition-colors"
                    >
                      인증번호 받기
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="text-base text-slate-800 font-medium">인증번호를 입력하세요</p>
                <p className="mt-0.5 text-base text-slate-500 leading-tight">
                  로그인한 전화번호로 보낸 인증번호가 맞으면 탈퇴합니다.
                </p>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={withdrawCodeInput}
                  onChange={(e) => {
                    setWithdrawCodeInput(e.target.value.replace(/\D/g, "").slice(0, 6));
                    setWithdrawError("");
                  }}
                  placeholder="인증번호 6자리"
                  className="mt-2 w-full min-h-12 px-3 py-2 rounded-2xl border border-slate-200 bg-white text-lg font-numeric focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3]"
                  aria-label="탈퇴 인증번호"
                  disabled={withdrawStep === "verifying"}
                />
                {withdrawStep === "verifying" ? (
                  <p className="mt-2 text-center text-base text-slate-500 py-2">확인 중...</p>
                ) : (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowWithdrawConfirm(false);
                        setWithdrawStep("ask");
                        setWithdrawCodeInput("");
                        setWithdrawError("");
                        withdrawConfirmationRef.current = null;
                      }}
                      className="flex-1 py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const code = withdrawCodeInput.trim();
                        if (code.length !== 6) {
                          setWithdrawError("인증번호 6자리를 입력해 주세요.");
                          return;
                        }
                        const conf = withdrawConfirmationRef.current;
                        if (!conf) {
                          setWithdrawError("인증번호를 다시 받아 주세요.");
                          setWithdrawStep("ask");
                          return;
                        }
                        setWithdrawError("");
                        setWithdrawStep("verifying");
                        try {
                          await confirmPhoneReauth(conf, code);
                          const result = await deleteCurrentAccount();
                          if (!result.ok) {
                            setWithdrawError(result.message ?? "탈퇴에 실패했습니다.");
                            setWithdrawStep("code");
                            return;
                          }
                          for (const id of loadGameList()) {
                            removeGameFromList(id);
                          }
                          saveGameList([]);
                          refreshListDisplay();
                          const cleared = { ...DEFAULT_MYINFO };
                          setMyInfo(cleared);
                          saveMyInfo(cleared);
                          setHasUploadedProfileAfterLogin(false);
                          setLoginGatePassed(false);
                          setAuthUid(null);
                          setPhoneStep("idle");
                          setPhoneNumberInput("");
                          setPhoneCodeInput("");
                          setPhoneError("");
                          phoneConfirmationResultRef.current = null;
                          setShowWithdrawConfirm(false);
                          setWithdrawStep("ask");
                          setWithdrawCodeInput("");
                          setWithdrawError("");
                          withdrawConfirmationRef.current = null;
                          setShareToast("계정을 탈퇴했습니다.");
                          setTimeout(() => setShareToast(null), 3000);
                        } catch (e: unknown) {
                          const errCode = e && typeof e === "object" && "code" in e ? (e as { code: string }).code : "";
                          let msg = e instanceof Error ? e.message : "인증에 실패했습니다.";
                          if (errCode === "auth/invalid-verification-code") msg = "인증번호가 올바르지 않습니다.";
                          if (errCode === "auth/code-expired") msg = "인증번호가 만료되었습니다. 다시 받아 주세요.";
                          setWithdrawError(msg);
                          setWithdrawStep("code");
                        }
                      }}
                      className="flex-1 py-1 rounded-xl text-base font-medium bg-red-600 text-white hover:bg-red-700 transition-colors"
                    >
                      탈퇴
                    </button>
                  </div>
                )}
              </>
            )}
            {withdrawError && (
              <p className="mt-2 text-base text-amber-600" role="alert">
                {withdrawError}
              </p>
            )}
          </div>
        </>
      )}

      <main
        ref={mainRef}
        className="flex-1 min-h-0 px-2 overflow-auto scroll-smooth"
        onTouchStart={handleMainTouchStart}
        onTouchMove={handleMainTouchMove}
        onTouchEnd={handleMainTouchEnd}
      >
        {navView === "setting" && (
        <div key={`setting-${settingRefreshKey}`} className="space-y-1 pt-1 animate-panel-enter">
        <section id="section-info" className="scroll-mt-1">
          {(() => {
            const draftId = pickCurrentActionGameId(loadGameList(), loadGame);
            if (!draftId) return null;
            const draftStage = gameStage(loadGame(draftId));
            const resumeLabel =
              draftStage === "사람 모으는 중"
                ? "진행 중인 경기가 있습니다. 이어서 모으세요."
                : draftStage === "대진 다시 필요"
                  ? "대진을 다시 만들어야 하는 경기가 있습니다."
                  : "진행 중인 경기가 있습니다. 이어서 하세요.";
            return (
              <button
                type="button"
                onClick={() => {
                  setNavView("record");
                  setSelectedGameId(draftId);
                }}
                className="w-full mb-2 px-3 py-3 rounded-2xl bg-[#fff6e8] text-left text-base text-amber-900 btn-tap leading-snug"
              >
                {resumeLabel}
              </button>
            );
          })()}
          <CreateFormatCatalog
            disabled={!isOnline}
            onSelectGame={(modeId) => {
              const mode = FORMAT_CATALOG.find((m) => m.id === modeId) ?? GAME_MODES.find((m) => m.id === modeId);
              if (!mode || mode.ready !== true) {
                setFormatIntroId(modeId);
                return;
              }
              setStartMethodModeId(mode.id);
            }}
          />
        </section>
        </div>
        )}
        {navView === "record" && (
        <div key="record-wrap" className="relative pt-1 min-h-full w-full animate-panel-enter">
        {!selectedGameId && (
        <div key="record-list" className="space-y-0.5 animate-fade-in-up">
          {(() => {
            void listRefreshKey;
            const gameIds = loadGameList();
            const uid = myInfo.uid ?? getCurrentUserUid();
            const sortedIds = sortGameIdsForList(gameIds, loadGame).filter((id) => {
              if (listFilter === "all") return true;
              const data = loadGame(id);
              const madeByMe = Boolean(uid && data.createdByUid && uid === data.createdByUid);
              if (listFilter === "mine") return madeByMe;
              return Boolean(uid && data.members.some((m) => m.linkedUid === uid));
            });
            return gameIds.length === 0 ? (
              <div className="px-2 py-1 space-y-1">
                <button
                  type="button"
                  onClick={() => setNavView("setting")}
                  className="keep-line w-full py-2 rounded-xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] transition-colors btn-tap"
                >
                  경기 만들기
                </button>
                <button
                  type="button"
                  onClick={() => setJoinLinkOpen((open) => !open)}
                  className="keep-line w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-[#0071e3] bg-white border-2 border-[#0071e3] hover:bg-[#0071e3]/5 transition-colors btn-tap"
                >
                  받은 링크로 들어가기
                </button>
                {joinLinkOpen && (
                  <div className="space-y-1 pt-1">
                    <input
                      type="text"
                      value={joinLinkInput}
                      onChange={(e) => setJoinLinkInput(e.target.value)}
                      placeholder="받은 링크를 붙여 넣으세요"
                      className="w-full min-h-12 py-2 px-3 text-lg rounded-2xl border border-[#d2d2d7] bg-white"
                      aria-label="받은 링크"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const id = parseShareParam(joinLinkInput);
                        if (!id) {
                          setShareToast("받은 링크를 붙여 넣어 주세요.");
                          setTimeout(() => setShareToast(null), 3000);
                          return;
                        }
                        setJoinLinkOpen(false);
                        setJoinLinkInput("");
                        processShareAndOpenDetail(id);
                      }}
                      className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] btn-tap"
                    >
                      들어가기
                    </button>
                  </div>
                )}
              </div>
            ) : (
            <>
            <div className="mb-2 px-0 space-y-1">
              <button
                type="button"
                onClick={() => setJoinLinkOpen((open) => !open)}
                className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-[#0071e3] bg-white border-2 border-[#0071e3] hover:bg-[#0071e3]/5 btn-tap"
              >
                받은 링크로 들어가기
              </button>
              {joinLinkOpen && (
                <div className="space-y-1">
                  <input
                    type="text"
                    value={joinLinkInput}
                    onChange={(e) => setJoinLinkInput(e.target.value)}
                    placeholder="받은 링크를 붙여 넣으세요"
                    className="w-full min-h-12 py-2 px-3 text-lg rounded-2xl border border-[#d2d2d7] bg-white"
                    aria-label="받은 링크"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const share = parseShareParam(joinLinkInput);
                      if (!share) {
                        setShareToast("받은 링크를 붙여 넣어 주세요.");
                        setTimeout(() => setShareToast(null), 3000);
                        return;
                      }
                      setJoinLinkOpen(false);
                      setJoinLinkInput("");
                      processShareAndOpenDetail(share);
                    }}
                    className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] btn-tap"
                  >
                    들어가기
                  </button>
                </div>
              )}
            </div>
            <div className="mb-2 grid grid-cols-3 gap-1 rounded-2xl bg-white border border-[#d7e0ec] p-1">
              {([
                { id: "all" as const, label: "전체" },
                { id: "mine" as const, label: "내가 만든" },
                { id: "joined" as const, label: "내가 참여" },
              ]).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setListFilter(tab.id)}
                  className={`keep-line min-h-11 rounded-xl px-1 text-base font-semibold btn-tap ${
                    listFilter === tab.id ? "bg-[#0071e3] text-white" : "text-slate-600"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {sortedIds.length === 0 && (
              <p className="px-2 py-2 text-center text-base text-slate-500">이 목록에 경기가 없습니다.</p>
            )}
            <ul className="space-y-2">
              {sortedIds.map((id, index) => {
                const data = loadGame(id);
                const mode = data.gameMode ? GAME_MODES.find((m) => m.id === data.gameMode) : null;
                const titleLabel = gameListTitle(data);
                const currentStage = gameStage(data);
                const isMenuOpen = listMenuOpenId === id;
                const staggerClass = ["animate-stagger-1", "animate-stagger-2", "animate-stagger-3", "animate-stagger-4", "animate-stagger-5", "animate-stagger-6", "animate-stagger-7", "animate-stagger-8", "animate-stagger-9", "animate-stagger-10", "animate-stagger-11", "animate-stagger-12"][index % 12];
                return (
                  <li key={id} className={`relative animate-fade-in-up ${staggerClass}`}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => { setListMenuOpenId(null); setSelectedGameId(id); }}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setListMenuOpenId(null); setSelectedGameId(id); } }}
                      style={{ touchAction: "pan-y" }}
                      className="w-full text-left px-3 py-3 pr-12 rounded-2xl bg-white border border-[#d7e0ec] hover:bg-[#f7faff] transition-all duration-200 btn-tap cursor-pointer card-app card-app-interactive"
                    >
                      <div className="flex items-center gap-2">
                        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#e8f1ff] p-0.5 text-[#0071e3]">
                          <FormatModeIcon modeId={mode?.id ?? data.gameMode ?? "individual"} className="h-full w-full" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="min-w-0 font-semibold text-slate-900 truncate text-lg leading-tight" title={titleLabel}>{titleLabel}</p>
                          <p className="mt-0.5 flex items-center gap-1 text-base text-slate-700">
                            <CalendarDays size={20} strokeWidth={2.25} className="shrink-0" aria-hidden />
                            <span className="truncate">{data.gameName?.trim() ? formatGameWhen(data) : (mode?.label ?? "경기")}</span>
                          </p>
                          <p className="mt-0.5">
                            <span className={`keep-line inline-flex rounded-xl px-2 py-0.5 text-base font-semibold ${
                              currentStage === "끝"
                                ? "bg-slate-100 text-slate-700"
                                : currentStage === "점수 적는 중"
                                  ? "bg-green-50 text-green-700"
                                  : currentStage === "사람 모으는 중"
                                    ? "bg-[#e8f1ff] text-[#0071e3]"
                                    : "bg-amber-50 text-amber-800"
                            }`}>{currentStage}</span>
                          </p>
                          <p className="mt-0.5 truncate text-base text-slate-700">
                            {(() => {
                              const uid = myInfo.uid ?? getCurrentUserUid();
                              const madeByMe = Boolean(uid && data.createdByUid && uid === data.createdByUid);
                              const onRoster = Boolean(uid && data.members.some((m) => m.linkedUid === uid));
                              const relation = madeByMe ? "내가 만듦" : onRoster ? "참여 중" : "보기만";
                              return `${gameListMeta(data)} · ${relation}`;
                            })()}
                          </p>
                        </div>
                      </div>
                    </div>
                    {/* 카드별 ... 메뉴 (삭제·공유) */}
                    <div className="absolute top-1 right-1">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setListMenuOpenId((prev) => (prev === id ? null : id)); }}
                        className="w-12 h-12 flex items-center justify-center rounded-2xl text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                        aria-label="메뉴"
                        aria-expanded={isMenuOpen}
                      >
                        <span className="text-base leading-none">⋯</span>
                      </button>
                      {isMenuOpen && (
                        <>
                          <div className="fixed inset-0 z-10" aria-hidden onClick={() => setListMenuOpenId(null)} />
                          <div className="absolute right-0 top-full mt-1 py-1 min-w-[100px] rounded-2xl bg-white border border-[#e8eef6] shadow-[0_8px_24px_rgba(47,91,160,0.12)] z-20">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleDeleteCard(id); }}
                              className="w-full min-h-12 text-left px-4 py-3 text-lg text-red-600 hover:bg-red-50 rounded-t-lg btn-tap"
                            >
                              {Boolean((myInfo.uid ?? getCurrentUserUid()) && data.createdByUid && (myInfo.uid ?? getCurrentUserUid()) === data.createdByUid)
                                ? "삭제"
                                : "이 경기에서 나가기"}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleShareCard(id); }}
                              className="w-full min-h-12 text-left px-4 py-3 text-lg text-slate-700 hover:bg-slate-50 rounded-b-lg btn-tap"
                            >
                              카톡으로 보내기
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            </>
            );
          })()}
        </div>
        )}

        {selectedGameId && (
        <div
          key="record-detail"
          className="absolute inset-0 pt-1 bg-[var(--background)]"
          style={{
            overflowY: "auto",
            WebkitOverflowScrolling: "touch",
            touchAction: "pan-y",
            animation: recordDetailClosing
              ? "slideOutToLeftOverlay 0.25s cubic-bezier(0.32, 0.72, 0, 1) forwards"
              : "slideInFromLeftOverlay 0.3s cubic-bezier(0.32, 0.72, 0, 1) forwards",
          }}
          onTouchStart={(e) => e.stopPropagation()}
        >
        <div className="space-y-2 pb-2">
        {/* 선택한 경기: 경기 요약·명단·대진·현황·랭킹 */}
          <div className="sticky top-0 z-10 pt-1 pb-1 bg-[var(--background)]">
          <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-2 border-b border-[#d7e0ec]">
            <button
              type="button"
              onClick={async () => {
                if (recordDetailClosing || effectiveGameId === null) return;
                /* 디바운스 대기 중인 저장 취소 후, DOM에서 경기 요약 최신값을 읽어 즉시 저장(편집 내용 유실 방지) */
                if (saveDebounceTimerRef.current) {
                  clearTimeout(saveDebounceTimerRef.current);
                  saveDebounceTimerRef.current = null;
                }
                saveDebounceRef.current = null;
                if (saveResultFirestoreTimerRef.current) {
                  clearTimeout(saveResultFirestoreTimerRef.current);
                  saveResultFirestoreTimerRef.current = null;
                }
                /* 저장 버튼 연타 시 state가 아직 반영 전일 수 있으므로, 로컬에 마지막 저장된 데이터(loadGame) 기준으로 payload 구성. 요약은 만든이만 반영 */
                const existing = loadGame(effectiveGameId);
                const gameNameEl = document.getElementById("game-name") as HTMLInputElement | null;
                const gameDateEl = document.getElementById("game-date") as HTMLInputElement | null;
                const gameTimeEl = document.getElementById("game-time") as HTMLSelectElement | null;
                const gameLocationEl = document.getElementById("game-location") as HTMLInputElement | null;
                const gameScoreLimitEl = document.getElementById("game-score-limit") as HTMLInputElement | null;
                const gameNameToSave = isGameSummaryEditable
                  ? (gameNameEl ? (gameNameEl.value.trim() || undefined) : (gameName.trim() || existing.gameName))
                  : existing.gameName;
                const baseSettings = existing.gameSettings ?? gameSettings;
                const dateToSave = isGameSummaryEditable
                  ? (gameDateEl ? (gameDateEl.value.trim() || gameSettings.date) : gameSettings.date)
                  : baseSettings.date;
                const timeToSave = isGameSummaryEditable
                  ? (gameTimeEl && TIME_OPTIONS_30MIN.includes(gameTimeEl.value) ? gameTimeEl.value : gameSettings.time)
                  : baseSettings.time;
                const locationToSave = isGameSummaryEditable
                  ? (gameLocationEl ? (gameLocationEl.value.trim() ?? gameSettings.location) : gameSettings.location)
                  : baseSettings.location;
                const scoreRaw = isGameSummaryEditable && gameScoreLimitEl?.value != null
                  ? parseInt(gameScoreLimitEl.value, 10)
                  : gameSettings.scoreLimit;
                const scoreLimitToSave = Number.isNaN(scoreRaw) ? 21 : Math.max(1, Math.min(99, scoreRaw));
                const membersToSave = hasSavedScore
                  ? (existing.members ?? [])
                  : applyMyProfileToMembers(existing.members ?? [], myProfileMemberId, myProfileForMembers);
                const payload = buildGameDataPayload(existing, {
                  members: membersToSave,
                  matches: existing.matches ?? [],
                  gameName: gameNameToSave,
                  gameMode: gameModeId,
                  gameSettings: { ...baseSettings, date: dateToSave, time: timeToSave, location: locationToSave, scoreLimit: scoreLimitToSave },
                  myProfileMemberId: myProfileMemberId ?? undefined,
                  playingMatchIds: selectedPlayingMatchIds,
                  playingUpdatedAt,
                  startMethod: gameStartMethod,
                  signupSlots,
                  signupOpen,
                  clubName: gameClubName || existing.clubName,
                });
                saveGame(effectiveGameId, payload);
                if (typeof navigator !== "undefined" && navigator.onLine) {
                  uploadSharedGameIfNeeded(payload)
                    .then((result) => applySharedWriteResult(result, payload, setLastFirestoreUploadBytes, setShareToast))
                    .catch(() => {});
                } else {
                  setShareToast("저장되었습니다. 네트워크 연결 후 동기화됩니다.");
                  setTimeout(() => setShareToast(null), 3000);
                }
                setSelectedGameId(null);
                setRecordDetailClosing(false);
              }}
              className="keep-line inline-flex items-center gap-1 min-h-12 py-2 text-lg font-medium text-[#0071e3] hover:underline"
            >
              <ChevronLeft size={22} strokeWidth={2.25} aria-hidden />
              내 경기
            </button>
            <p className="min-w-0 flex-1 truncate text-right text-base font-semibold text-slate-800 pr-1">
              {gameName.trim() || gameListTitle({ gameName, gameMode: gameModeId, gameSettings })}
            </p>
          </div>
          <div className="flex items-center justify-around px-1 py-1">
            {([
              { id: "people" as const, label: "사람", Icon: Users },
              { id: "score" as const, label: "점수", Icon: ClipboardList },
              { id: "result" as const, label: "성적", Icon: Medal },
            ]).map((s) => {
              const active = detailStep === s.id || (s.id === "score" && detailStep === "draw");
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setDetailStep(s.id)}
                  className={`keep-line flex-1 min-h-12 py-2 text-lg font-semibold rounded-xl btn-tap inline-flex items-center justify-center gap-1 ${active ? "text-white bg-[#0071e3]" : "text-slate-600"}`}
                >
                  <s.Icon size={22} strokeWidth={2.25} aria-hidden />
                  {s.label}
                </button>
              );
            })}
          </div>
          </div>
          </div>

          {detailStep === "people" && (
          <div className="flex flex-col">
          {rankingConfirmed && (
            <p className="mt-1 px-1 text-base text-slate-600">순위가 확정되었습니다. 명단을 고치려면 아래를 여세요.</p>
          )}
          {/* 경기 요약 카드 */}
          <details className={`rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden mt-1 card-app ${rankingConfirmed ? "order-3" : "order-2"}`}>
            <summary className="px-4 py-3 flex items-center justify-between gap-2 cursor-pointer">
              <h3 className="text-xl font-semibold text-slate-900 leading-tight">경기 정보</h3>
              {!(matches.length > 0 && matches.every((m) => isFinishedScore(m))) && !isGameSummaryEditable && <span className="keep-line text-base text-slate-500">만든이만 수정</span>}
            </summary>
            {matches.length > 0 && matches.every((m) => isFinishedScore(m)) ? (
            <div className="px-4 py-3 space-y-1">
              <p className="text-lg font-semibold text-slate-900">{gameName.trim() || gameMode.label}</p>
              <p className="text-base text-slate-700">
                {(() => {
                  const date = gameSettings.date?.trim();
                  const time = gameSettings.time?.trim();
                  const loc = gameSettings.location?.trim();
                  const parts: string[] = [];
                  if (date) {
                    const [, m, d] = date.split("-");
                    if (m && d) parts.push(`${parseInt(m, 10)}월 ${parseInt(d, 10)}일`);
                  }
                  if (time) parts.push(time);
                  if (loc) parts.push(loc);
                  return parts.length > 0 ? parts.join(" · ") : "날짜 미정";
                })()}
              </p>
              <p className="text-base text-slate-700">{members.length}명 · 한 경기 {gameSettings.scoreLimit}점 · 끝</p>
            </div>
            ) : (
            <div className="px-4 py-3 space-y-3">
              <p className="text-base text-slate-600">
                {gameMode.label} · 만든이 {loadGame(effectiveGameId ?? "").createdByName || myInfo.name || "-"}
                {gameClubName.trim() ? ` · ${gameClubName.trim()}` : ""}
              </p>
              <p className="text-lg font-medium text-slate-800">
                {members.length < gameMode.minPlayers
                  ? `${members.length}명입니다. ${gameMode.minPlayers}명이 되면 대진을 만듭니다.`
                  : members.length > gameMode.maxPlayers
                    ? `${members.length}명입니다. 최대 ${gameMode.maxPlayers}명까지입니다.`
                    : `${members.length}명 · 모두 ${getTargetTotalGames(members.length)}경기 · 한 사람 ${getTargetTotalGames(members.length) > 0 ? Math.round((getTargetTotalGames(members.length) * 4) / members.length) : "-"}경기`}
              </p>
              <label className="block space-y-1">
                <span className="text-lg font-medium text-slate-700">경기 이름</span>
                <input
                  id="game-name"
                  type="text"
                  value={gameName}
                  onChange={(e) => setGameName(e.target.value)}
                  onFocus={() => { gameSummaryFocusedRef.current = true; }}
                  onBlur={() => { gameSummaryFocusedRef.current = false; }}
                  placeholder="없어도 됩니다"
                  disabled={!isGameSummaryEditable}
                  className="w-full min-h-12 px-3 py-2 rounded-2xl border border-[#d2d2d7] bg-[#fbfbfd] text-[#1d1d1f] placeholder:text-[#6e6e73] text-lg focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3] disabled:opacity-70 disabled:cursor-not-allowed"
                  aria-label="경기 이름"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-lg font-medium text-slate-700">날짜</span>
                  <input
                    id="game-date"
                    type="date"
                    value={gameSettings.date}
                    onChange={(e) => setGameSettings((s) => ({ ...s, date: e.target.value }))}
                    onFocus={() => { gameSummaryFocusedRef.current = true; }}
                    onBlur={() => { gameSummaryFocusedRef.current = false; }}
                    disabled={!isGameSummaryEditable}
                    className="w-full min-h-12 px-3 py-2 rounded-2xl border border-[#d2d2d7] bg-[#fbfbfd] text-[#1d1d1f] text-lg focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3] disabled:opacity-70 disabled:cursor-not-allowed"
                    aria-label="날짜"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-lg font-medium text-slate-700">시작 시간</span>
                  <select
                    id="game-time"
                    value={TIME_OPTIONS_30MIN.includes(gameSettings.time) ? gameSettings.time : TIME_OPTIONS_30MIN[0]}
                    onChange={(e) => setGameSettings((s) => ({ ...s, time: e.target.value }))}
                    onFocus={() => { gameSummaryFocusedRef.current = true; }}
                    onBlur={() => { gameSummaryFocusedRef.current = false; }}
                    disabled={!isGameSummaryEditable}
                    className="w-full min-h-12 px-3 py-2 rounded-2xl border border-[#d2d2d7] bg-[#fbfbfd] text-[#1d1d1f] text-lg focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3] disabled:opacity-70 disabled:cursor-not-allowed"
                    aria-label="시작 시간 (30분 단위)"
                  >
                    {TIME_OPTIONS_30MIN.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-lg font-medium text-slate-700">장소</span>
                <input
                  id="game-location"
                  type="text"
                  value={gameSettings.location}
                  onChange={(e) => setGameSettings((s) => ({ ...s, location: e.target.value }))}
                  onFocus={() => { gameSummaryFocusedRef.current = true; }}
                  onBlur={() => { gameSummaryFocusedRef.current = false; }}
                  placeholder="없어도 됩니다"
                  disabled={!isGameSummaryEditable}
                  className="w-full min-h-12 px-3 py-2 rounded-2xl border border-[#d2d2d7] bg-[#fbfbfd] text-[#1d1d1f] placeholder:text-[#6e6e73] text-lg focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3] disabled:opacity-70 disabled:cursor-not-allowed"
                  aria-label="장소"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-lg font-medium text-slate-700">한 경기 점수</span>
                <div className="flex items-center gap-2">
                  <input
                    id="game-score-limit"
                    type="number"
                    min={1}
                    max={99}
                    value={gameSettings.scoreLimit}
                    onChange={(e) => {
                      if (e.target.value === "") {
                        setGameSettings((s) => ({ ...s, scoreLimit: 21 }));
                        return;
                      }
                      const v = parseInt(e.target.value, 10);
                      const num = Number.isNaN(v) ? 21 : Math.max(1, Math.min(99, v));
                      setGameSettings((s) => ({ ...s, scoreLimit: num }));
                    }}
                    onFocus={() => { gameSummaryFocusedRef.current = true; }}
                    onBlur={() => { gameSummaryFocusedRef.current = false; }}
                    placeholder="21"
                    disabled={!isGameSummaryEditable}
                    className="w-28 min-h-12 px-3 py-2 rounded-2xl border border-[#d2d2d7] bg-[#fbfbfd] text-[#1d1d1f] text-lg focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:opacity-70 disabled:cursor-not-allowed"
                    aria-label="한 경기당 득점 제한 (직접 입력)"
                  />
                  <span className="text-lg text-slate-600">점</span>
                </div>
              </label>
            </div>
            )}
          </details>

          {/* 경기 명단 카드 - 报名名单 스타일 */}
          <div id="section-members" className={`rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden mt-1 scroll-mt-1 card-app ${rankingConfirmed ? "order-2" : "order-1"}`}>
            <div className="px-4 py-3 border-b border-[#e8eef6] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xl font-semibold text-slate-800">참가 명단</h3>
                <p className="text-base text-slate-600 mt-1 leading-snug">
                  {gameStartMethod === "signup"
                      ? (signupOpen ? "빈 자리를 눌러 참가합니다." : "신청이 멈춰 있습니다.")
                      : matches.length > 0
                        ? "연동된 사람이 명단을 바꿀 수 있습니다. 바뀌면 대진을 다시 만드세요."
                        : "나는 이미 들어가 있습니다. 친구나 이름으로 사람을 더 넣으세요."}
                </p>
              </div>
              <span className="shrink-0 px-3 py-1 rounded-xl text-lg font-medium bg-slate-100 text-slate-700 border border-slate-200">
                {gameStartMethod === "signup" ? `${members.length}/${signupSlots}` : `${members.length}명`}
              </span>
            </div>
            <ul className="divide-y divide-slate-100">
              {members.map((m, i) => (
                <li key={m.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-8 text-lg text-slate-500">{i + 1}</span>
                  <ProfileAvatar
                    url={Boolean((myInfo.uid ?? getCurrentUserUid()) && m.linkedUid && (myInfo.uid ?? getCurrentUserUid()) === m.linkedUid) ? myInfo.profileImageUrl : undefined}
                    name={m.name}
                    gender={m.gender}
                    grade={m.grade}
                    size={64}
                    linked={Boolean(m.linkedUid)}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-medium text-slate-800 truncate">{m.name}</p>
                  </div>
                  {(!rankingConfirmed || finishedRosterOpen) && (canManageGame || Boolean((myInfo.uid ?? getCurrentUserUid()) && m.linkedUid && (myInfo.uid ?? getCurrentUserUid()) === m.linkedUid)) ? (
                    <button
                      type="button"
                      onClick={() => removeMember(m.id)}
                      className="min-h-12 px-4 rounded-2xl text-lg text-slate-700 bg-slate-100 btn-tap"
                      aria-label={`${m.name} 제거`}
                    >
                      빼기
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {gameStartMethod === "signup" && members.length < signupSlots && (
              <div className="px-2 py-1 space-y-1">
                {Array.from({ length: signupSlots - members.length }, (_, i) => members.length + i + 1).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    disabled={!signupOpen}
                    onClick={() => {
                      if (!isOnRoster && signupOpen) {
                        const name = myInfo.name?.trim();
                        if (!name) return;
                        addMemberAsMe(name, myInfo.gender ?? "M", myInfo.grade ?? "D");
                        if (effectiveGameId != null) enrollGameInMyList(effectiveGameId);
                        return;
                      }
                      if (canManageGame) setFriendPickerOpen(true);
                    }}
                    className="w-full min-h-12 py-3 rounded-2xl border-2 border-dashed border-slate-300 text-lg text-slate-600 btn-tap disabled:opacity-60"
                  >
                    {slot}번 빈 자리, 눌러서 참가
                  </button>
                ))}
              </div>
            )}
            {canManageGame && gameStartMethod === "signup" && (
              <div className="border-t border-[#e8eef6] px-2 py-1 flex gap-2">
                <button
                  type="button"
                  onClick={() => setSignupSlots((n) => Math.min(gameMode.maxPlayers, n + 1))}
                  className="flex-1 min-h-12 py-2 rounded-2xl text-base bg-slate-100 text-slate-700 btn-tap"
                >
                  자리 늘리기
                </button>
                <button
                  type="button"
                  onClick={() => setSignupSlots((n) => Math.max(members.length, gameMode.minPlayers, n - 1))}
                  className="flex-1 min-h-12 py-2 rounded-2xl text-base bg-slate-100 text-slate-700 btn-tap"
                >
                  자리 줄이기
                </button>
                <button
                  type="button"
                  onClick={() => setSignupOpen((open) => !open)}
                  className="flex-1 min-h-12 py-2 rounded-2xl text-base bg-slate-100 text-slate-700 btn-tap"
                >
                  {signupOpen ? "신청 멈추기" : "신청 다시 받기"}
                </button>
              </div>
            )}
            {rankingConfirmed && !finishedRosterOpen && canManageGame && (
              <div className="border-t border-[#e8eef6] px-2 py-2">
                <button
                  type="button"
                  onClick={() => setFinishedRosterOpen(true)}
                  className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-[#0071e3] bg-white border-2 border-[#0071e3] btn-tap"
                >
                  명단 고치기
                </button>
              </div>
            )}
            {canManageGame && (!rankingConfirmed || finishedRosterOpen) && (
            <div className="border-t border-[#e8eef6] px-2 py-1 space-y-1">
              <button
                type="button"
                onClick={() => setFriendPickerOpen(true)}
                className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-[#0071e3] bg-white border-2 border-[#0071e3] btn-tap"
              >
                친구에서 넣기
              </button>
              <div className="space-y-2">
                <p className="text-lg font-medium text-slate-700">이름 넣기</p>
                <input
                  type="text"
                  value={newMemberName}
                  onChange={(e) => setNewMemberName(e.target.value)}
                  placeholder="이름"
                  aria-label="이름"
                  className="w-full min-h-12 px-3 py-2 text-lg rounded-2xl border border-[#d2d2d7] bg-[#fbfbfd] text-[#1d1d1f] placeholder:text-[#6e6e73] focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3]"
                />
                <div className="flex gap-2">
                  <button type="button" onClick={() => setNewMemberGender("M")} className={`flex-1 min-h-12 rounded-2xl text-lg btn-tap ${newMemberGender === "M" ? "bg-[#0071e3] text-white" : "bg-slate-100 text-slate-700"}`}>남자</button>
                  <button type="button" onClick={() => setNewMemberGender("F")} className={`flex-1 min-h-12 rounded-2xl text-lg btn-tap ${newMemberGender === "F" ? "bg-[#0071e3] text-white" : "bg-slate-100 text-slate-700"}`}>여자</button>
                </div>
                <p className="text-base text-slate-500">급수: A가 가장 높고, D가 처음입니다.</p>
                <div className="grid grid-cols-4 gap-2">
                  {(["A", "B", "C", "D"] as Grade[]).map((g) => (
                    <button key={g} type="button" onClick={() => setNewMemberGrade(g)} className={`min-h-12 rounded-2xl text-lg font-semibold btn-tap ${newMemberGrade === g ? "bg-[#0071e3] text-white" : "bg-slate-100 text-slate-700"}`}>{g}</button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = newMemberName.trim();
                    if (!trimmed) {
                      alert("이름을 입력해 주세요.");
                      return;
                    }
                    if (members.length >= gameMode.maxPlayers) {
                      alert(`경기 인원은 최대 ${gameMode.maxPlayers}명까지입니다.`);
                      return;
                    }
                    addMember(trimmed, newMemberGender, newMemberGrade);
                    setNewMemberName("");
                  }}
                  className="w-full min-h-12 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] transition-colors btn-tap"
                >
                  이 사람 넣기
                </button>
              </div>
            </div>
            )}
            <div className="border-t border-[#e8eef6] px-2 py-1 space-y-1">
              {!isOnRoster && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const name = myInfo.name?.trim();
                  if (!name) {
                    alert("나의 정보에서 이름을 먼저 넣어 주세요.");
                    return;
                  }
                  const uid = myInfo.uid ?? getCurrentUserUid();
                  if (uid && members.some((m) => m.linkedUid === uid)) {
                    alert("이미 명단에 있습니다.");
                    return;
                  }
                  if (!uid && members.some((m) => m.name === name)) {
                    alert("이미 명단에 있습니다.");
                    return;
                  }
                  if (members.length >= gameMode.maxPlayers) {
                    alert(`경기 인원은 최대 ${gameMode.maxPlayers}명까지입니다.`);
                    return;
                  }
                  addMemberAsMe(name, myInfo.gender ?? "M", myInfo.grade ?? "D");
                  if (effectiveGameId != null) {
                    enrollGameInMyList(effectiveGameId);
                  }
                }}
                className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors btn-tap"
              >
                내가 참가
              </button>
              )}
              {effectiveGameId != null && (
              <button
                type="button"
                onClick={() => handleShareCard(effectiveGameId)}
                className={`w-full min-h-12 py-3 rounded-2xl text-lg font-semibold btn-tap ${
                  canManageGame && matches.length === 0 && members.length >= gameMode.minPlayers && members.length <= gameMode.maxPlayers
                    ? "text-[#0071e3] bg-white border-2 border-[#0071e3]"
                    : "text-white bg-[#0071e3] hover:bg-[#0077ed]"
                }`}
              >
                카톡으로 보내기
              </button>
              )}
              {canManageGame && matches.length === 0 && members.length >= gameMode.minPlayers && members.length <= gameMode.maxPlayers && (
                <p className="text-base text-slate-700 text-center">{gameMode.minPlayers}명이 모였습니다. 대진 만들기를 누르세요.</p>
              )}
              {canManageGame && matches.length === 0 && (
              <button
                type="button"
                disabled={members.length < gameMode.minPlayers || members.length > gameMode.maxPlayers}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (members.length < gameMode.minPlayers || members.length > gameMode.maxPlayers) {
                    setShareToast(`인원은 ${gameMode.minPlayers}~${gameMode.maxPlayers}명이어야 합니다.`);
                    setTimeout(() => setShareToast(null), 3000);
                    return;
                  }
                  doMatch();
                }}
                className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] btn-tap disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed"
              >
                대진 만들기
              </button>
              )}
              {rosterOutOfSync && matches.length > 0 && (
                <p className="text-base text-amber-800 text-center">{rosterNeedsRedrawMessage(members.length, gameMode.minPlayers, gameMode.maxPlayers, remainingGames)}</p>
              )}
              {canManageGame && rosterOutOfSync && matches.length > 0 && (
                <button
                  type="button"
                  disabled={members.length < gameMode.minPlayers || members.length > gameMode.maxPlayers}
                  onClick={() => setShowRegenerateConfirm(true)}
                  className="w-full py-2 rounded-xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] btn-tap disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed"
                >
                  대진 다시 만들기
                </button>
              )}
              {members.length < gameMode.minPlayers && (
                <p className="text-base text-slate-500 text-center">아직 {gameMode.minPlayers}명이 안 됐습니다.</p>
              )}
              {members.length > gameMode.maxPlayers && (
                <p className="text-base text-slate-500 text-center">인원은 {gameMode.maxPlayers}명까지입니다.</p>
              )}
            </div>
          </div>
          </div>
          )}

          {detailStep === "draw" && (
          <>
          {canManageGame && rosterOutOfSync && matches.length > 0 && (
            <div className="rounded-3xl bg-amber-50 border border-amber-200 px-3 py-1 space-y-1">
              <p className="text-base text-amber-900 text-center">{rosterNeedsRedrawMessage(members.length, gameMode.minPlayers, gameMode.maxPlayers, remainingGames)}</p>
              <button
                type="button"
                disabled={members.length < gameMode.minPlayers || members.length > gameMode.maxPlayers}
                onClick={() => setShowRegenerateConfirm(true)}
                className="w-full py-2 rounded-xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] btn-tap disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed"
              >
                대진 다시 만들기
              </button>
            </div>
          )}
          {canManageGame && matches.length > 0 && !rosterOutOfSync && !hasSavedScore && rosterChangedSinceGenerate && (
            <button
              type="button"
              onClick={() => setShowRegenerateConfirm(true)}
              className="w-full py-2 rounded-xl text-lg font-semibold text-[#0071e3] bg-white border-2 border-[#0071e3] btn-tap"
            >
              대진 다시 만들기
            </button>
          )}
          </>
          )}

          {detailStep === "score" && matches.length === 0 && (
            <p className="text-lg text-slate-600 text-center px-2 py-3 leading-snug">아직 대진이 없습니다. 사람에서 사람을 모은 뒤 대진 만들기를 누르세요.</p>
          )}
          {(detailStep === "draw" || detailStep === "score") && matches.length > 0 && (
          <>
          {detailStep === "score" && rosterOutOfSync && (
            <p className="text-base text-amber-800 text-center px-2 py-0.5">{rosterNeedsRedrawMessage(members.length, gameMode.minPlayers, gameMode.maxPlayers, remainingGames)}</p>
          )}
          {detailStep === "score" && !isOnRoster && (
            <p className="text-base text-slate-600 text-center px-2 py-0.5">명단에 있어야 점수를 적을 수 있습니다.</p>
          )}
          {/* 매치 목록 - 1줄씩 */}
          <section id="section-matches" className="scroll-mt-1">
          {matches.length > 0 && (
            <div className="mt-1 space-y-2">
              <div className="rounded-2xl bg-white border border-[#d7e0ec] px-3 py-2 card-app">
                <h3 className="text-lg font-semibold text-slate-900">{detailStep === "score" ? "점수" : "대진표"}</h3>
                {detailStep === "score" && (() => {
                  const ids = new Set<string>();
                  matches.forEach((m) => {
                    ids.add(m.team1.players[0].id);
                    ids.add(m.team1.players[1].id);
                    ids.add(m.team2.players[0].id);
                    ids.add(m.team2.players[1].id);
                  });
                  const memberCount = ids.size;
                  const completedCount = matches.filter((m) => isFinishedScore(m)).length;
                  const ongoingCount = playingMatches.length;
                  const waitingCount = matches.length - completedCount - ongoingCount;
                  return (
                    <>
                      <p className="text-base text-slate-700 mt-1 leading-snug">
                        {memberCount}명 · {matches.length}경기
                      </p>
                      <p className="text-base text-slate-700 leading-snug">
                        끝 {completedCount} · 치는 중 {ongoingCount} · 남음 {waitingCount}
                      </p>
                    </>
                  );
                })()}
                {detailStep === "score" && playingMatches.length > 0 && (
                  <p className="text-base text-slate-600 mt-1">
                    치는 중을 다시 누르면 표시가 풀립니다. 지금 칠 수 있는 경기 {playableMatches.length}개
                  </p>
                )}
              </div>
              <div className="space-y-2">
                {matches.map((m, index) => {
                  const isDone = isFinishedScore(m);
                  const isCurrent = !isDone && playingMatchIdsSet.has(String(m.id));
                  const isPlayable =
                    !isDone &&
                    !isCurrent &&
                    playableMatchIdsSet.has(String(m.id));
                  const statusLabel = isDone ? "끝" : isCurrent ? "치는 중" : isPlayable ? "칠 수 있음" : "기다림";
                  const canRecordThis = canRecordScores && matchPlayersOnRoster(m, members);
                  const canSelect = detailStep === "score" && !isDone && canRecordThis;
                  const history = m.savedHistory && m.savedHistory.length > 0 ? m.savedHistory : (m.savedAt ? [{ at: m.savedAt, by: m.savedBy ?? "", savedByName: null }] : []);
                  const lastSaved = history.length > 0 ? history[history.length - 1] : null;
                  const savedByName = lastSaved?.savedByName ?? (lastSaved?.by ? members.find((p) => p.id === lastSaved.by)?.name : null);
                  const savedAtStr = lastSaved ? formatSavedAt(lastSaved.at) : "";
                  return (
                    <div key={m.id} id={`match-${m.id}`}>
                    <ScoreMatchCard
                      index={index}
                      team1={m.team1.players}
                      team2={m.team2.players}
                      score1={m.score1}
                      score2={m.score2}
                      isDone={isDone}
                      isCurrent={isCurrent}
                      isPlayable={isPlayable}
                      statusLabel={statusLabel}
                      canSelect={canSelect}
                      canRecordScores={canRecordThis}
                      showScoreActions={detailStep === "score"}
                      editing={editingScoreMatchId === m.id}
                      input1={scoreInputs[m.id]?.s1 ?? (m.score1 != null ? String(m.score1) : "")}
                      input2={scoreInputs[m.id]?.s2 ?? (m.score2 != null ? String(m.score2) : "")}
                      scoreLimit={scoreLimit}
                      scoreCap={scoreCap}
                      highlightMemberId={highlightMemberId}
                      myUid={myInfo.uid ?? getCurrentUserUid()}
                      myPhotoUrl={myInfo.profileImageUrl}
                      savedByName={savedByName ?? null}
                      savedAtLabel={savedAtStr}
                      history={history.map((item) => ({
                        ...item,
                        timeLabel: formatSavedAt(item.at),
                      }))}
                      historyOpen={historyMatchId === m.id}
                      onTogglePlaying={() => togglePlayingMatch(m.id)}
                      onToggleHighlight={(id) => setHighlightMemberId((prev) => (prev === id ? null : id))}
                      onStartEdit={() => {
                        setScoreInputs((prev) => ({
                          ...prev,
                          [m.id]: {
                            s1: m.score1 != null ? String(m.score1) : "",
                            s2: m.score2 != null ? String(m.score2) : "",
                          },
                        }));
                        setEditingScoreMatchId(m.id);
                      }}
                      onCancelEdit={() => {
                        setScoreInputs((prev) => ({
                          ...prev,
                          [m.id]: {
                            s1: m.score1 != null ? String(m.score1) : "",
                            s2: m.score2 != null ? String(m.score2) : "",
                          },
                        }));
                        setEditingScoreMatchId(null);
                      }}
                      onChangeScore={(side, value) => updateScoreInput(m.id, side, value)}
                      onSave={() => saveResult(m.id)}
                      onToggleHistory={() => setHistoryMatchId((prev) => (prev === m.id ? null : m.id))}
                    />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
          </>
          )}

        {detailStep === "result" && matches.length === 0 && (
          <p className="text-base text-slate-500 text-center px-2 py-3">대진을 만든 뒤 점수를 적으면 순위가 나옵니다.</p>
        )}
        {detailStep === "result" && matches.length > 0 && (
        <>
        {/* 경기 결과(랭킹) 카드 */}
        <section id="section-ranking" className="scroll-mt-1">
          <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
            <div className="px-3 py-2 border-b border-[#d7e0ec]">
              <h3 className="text-lg font-semibold text-slate-900">경기 결과</h3>
              <p className="text-base text-slate-600 mt-1">이긴 횟수가 많은 사람이 위에 있습니다. 같으면 점수 차이, 그다음 급수로 정합니다.</p>
              {rankingConfirmed ? (
                <p className="text-base font-semibold text-slate-800 mt-1">순위 확정 · 남은 경기 0</p>
              ) : (
                <p className="text-base text-slate-600 mt-1">남은 경기 {remainingGames} · 순위는 아직 확정 전입니다.</p>
              )}
              {rosterOutOfSync && (
                <p className="text-base text-amber-800 mt-1">{rosterNeedsRedrawMessage(members.length, gameMode.minPlayers, gameMode.maxPlayers, remainingGames)}</p>
              )}
            </div>
            {matches.length === 0 ? (
              <p className="px-2 py-1 text-base text-slate-500 text-center">점수를 적으면 여기에 순위가 나옵니다.</p>
            ) : (
            <ul className="divide-y divide-slate-100">
              {ranking.map((m, i) => {
                const rank = i + 1;
                const isTop3 = rank <= 3;
                const rowBg = rank === 1 ? "bg-amber-50/80" : rank === 2 ? "bg-slate-100/80" : rank === 3 ? "bg-amber-100/50" : "hover:bg-slate-50/80";
                const medalColor = rank === 1 ? "#E5A00D" : rank === 2 ? "#94A3B8" : "#B45309";
                const medalStroke = rank === 1 ? "#C4890C" : rank === 2 ? "#64748B" : "#92400E";
                return (
                  <li key={m.id} className={`flex items-center gap-2 px-3 py-2 min-h-0 leading-tight ${rowBg}`}>
                    <span className="w-14 h-14 flex items-center justify-center flex-shrink-0">
                      {isTop3 ? (
                        <span className="relative inline-flex items-center justify-center" aria-label={`${rank}위`}>
                          <svg width="46" height="50" viewBox="0 0 24 26" fill="none" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md">
                            <defs>
                              <linearGradient id={`medalGrad${rank}`} x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stopColor={rank === 1 ? "#FFF4B8" : rank === 2 ? "#E8ECF1" : "#E8C89C"} />
                                <stop offset="35%" stopColor={medalColor} />
                                <stop offset="70%" stopColor={medalStroke} />
                                <stop offset="100%" stopColor={rank === 1 ? "#B8860B" : rank === 2 ? "#64748B" : "#783F04"} />
                              </linearGradient>
                              <linearGradient id={`medalShine${rank}`} x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stopColor="rgba(255,255,255,0.65)" />
                                <stop offset="50%" stopColor="rgba(255,255,255,0.15)" />
                                <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                              </linearGradient>
                              <linearGradient id={`ringGrad${rank}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                <stop offset="0%" stopColor={rank === 1 ? "#D4A017" : rank === 2 ? "#94A3B8" : "#A0522D"} />
                                <stop offset="100%" stopColor={medalStroke} />
                              </linearGradient>
                              <filter id={`medalShadow${rank}`} x="-20%" y="-20%" width="140%" height="140%">
                                <feDropShadow dx="0" dy="1" stdDeviation="0.8" floodColor="rgba(0,0,0,0.25)" />
                              </filter>
                            </defs>
                            <g filter={`url(#medalShadow${rank})`}>
                              {/* 목줄 고리 */}
                              <rect x="9" y="0.5" width="6" height="2.5" rx="1.25" fill={`url(#ringGrad${rank})`} stroke={medalStroke} strokeWidth="0.6" />
                              {/* 목줄 리본 */}
                              <path d="M 10.5 3 L 11.3 4.5 L 12 4.2 L 12.7 4.5 L 13.5 3 L 12 4 Z" fill={`url(#ringGrad${rank})`} stroke={medalStroke} strokeWidth="0.4" opacity={0.95} />
                              {/* 메달 원판 - 그라데이션 */}
                              <circle cx="12" cy="13" r="9" fill={`url(#medalGrad${rank})`} stroke={medalStroke} strokeWidth="1.2" />
                              {/* 메달 테두리 내부 링 */}
                              <circle cx="12" cy="13" r="7.2" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="0.8" />
                              <circle cx="12" cy="13" r="5.8" fill="none" stroke="rgba(0,0,0,0.12)" strokeWidth="0.4" />
                              {/* 상단 하이라이트 (광택) */}
                              <ellipse cx="12" cy="10.5" rx="5" ry="3" fill={`url(#medalShine${rank})`} />
                              {/* 순위 숫자 */}
                              <text x="12" y="16" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="bold" fontFamily="system-ui" stroke="rgba(0,0,0,0.2)" strokeWidth="0.6">{rank}</text>
                            </g>
                          </svg>
                        </span>
                      ) : (
                        <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-slate-200 text-xl font-semibold text-slate-800" aria-label={`${rank}위`}>{rank}</span>
                      )}
                    </span>
                    <ProfileAvatar
                      url={Boolean((myInfo.uid ?? getCurrentUserUid()) && m.linkedUid && (myInfo.uid ?? getCurrentUserUid()) === m.linkedUid) ? myInfo.profileImageUrl : undefined}
                      name={m.name}
                      gender={m.gender}
                      grade={m.grade}
                      size={60}
                      linked={Boolean(m.linkedUid)}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="keep-line truncate text-lg font-medium text-slate-800">{m.name}</p>
                      <p className="text-base text-slate-600 leading-snug">
                        {m.wins}번 이김 · {m.losses}번 짐
                      </p>
                      <p className="keep-line text-base text-slate-600 leading-snug">
                        점수차 {m.pointDiff >= 0 ? "+" : ""}{m.pointDiff}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
            )}
            {rankingConfirmed && effectiveGameId != null && (
              <div className="px-3 py-3 border-t border-[#d7e0ec]">
                <button
                  type="button"
                  onClick={() => handleShareCard(effectiveGameId)}
                  className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] btn-tap"
                >
                  카톡으로 보내기
                </button>
              </div>
            )}
          </div>
        </section>
        </>
        )}

        </div>
        </div>
        )}
        </div>
        )}
        {navView === "myinfo" && (
          <div key="myinfo" className="pt-1 space-y-2 animate-panel-enter">
            {!isProfileComplete && (
              <p className="text-lg text-slate-600 px-1">이름을 저장하면 경기를 이용할 수 있습니다.</p>
            )}
            {/* 로그인 상태: 전화번호 + 로그아웃 */}
            {loginGatePassed && (
              <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
                <div className="px-3 py-3 flex items-center gap-3">
                  <ProfileAvatar url={myInfo.profileImageUrl} name={myInfo.name} gender={myInfo.gender} grade={myInfo.grade ?? "D"} size={80} linked />
                  <div className="min-w-0 flex-1">
                    <p className="text-base text-slate-600">전화번호 로그인</p>
                    <p className="text-lg font-semibold text-slate-900 truncate">{myInfo.name || "이름 없음"}</p>
                    <p className="text-base text-slate-600 truncate">{myInfo.clubName?.trim() || "클럽 없음"}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setProfileEditOpen(true)}
                    className="keep-line shrink-0 min-h-12 px-3 py-2 rounded-xl text-lg font-medium text-[#0071e3] bg-white border-2 border-[#0071e3] hover:bg-[#0071e3]/5 transition-colors btn-tap"
                  >
                    꾸미기
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="keep-line w-full min-h-12 px-4 py-2 border-t border-[#e8eef6] text-lg font-medium text-slate-700 btn-tap inline-flex items-center justify-center gap-2"
                >
                  <LogOut size={22} strokeWidth={2.25} aria-hidden />
                  로그아웃
                </button>
              </div>
            )}

            {loginGatePassed && (
              <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
                <div className="px-3 py-2 space-y-1">
                  <h3 className="keep-line text-lg font-semibold text-slate-900 flex items-center gap-2">
                    <Users size={22} strokeWidth={2.25} className="text-[#0071e3]" aria-hidden />
                    친구
                  </h3>
                  <FriendBook
                    friends={myInfo.friends ?? []}
                    recent={recentPeopleFromGames(myInfo.name.trim())}
                    onChange={(friends) => {
                      const next = { ...myInfo, friends };
                      setMyInfo(next);
                      saveMyInfo(next);
                      const uid = myInfo.uid ?? getCurrentUserUid();
                      if (uid) setRemoteProfile(uid, next).catch(() => {});
                    }}
                  />
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
              <div className="px-3 py-2">
                <h3 className="keep-line text-lg font-semibold text-slate-900 flex items-center gap-2">
                  <Trophy size={22} strokeWidth={2.25} className="text-[#0071e3]" aria-hidden />
                  나의 전적
                </h3>
                {(() => {
                  const records = myWinRecordsByMode(
                    loadGameList().map((id) => loadGame(id)),
                    myInfo.uid ?? getCurrentUserUid()
                  );
                  if (records.length === 0) {
                    return <p className="mt-1 text-slate-600 text-base leading-snug">아직 끝난 경기가 없습니다.</p>;
                  }
                  return (
                    <ul className="mt-2 divide-y divide-[#e8eef6]">
                      {records.map((row) => (
                        <li key={row.modeId} className="flex items-center gap-2 py-2">
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#e8f1ff] p-0.5 text-[#0071e3]">
                            <FormatModeIcon modeId={row.modeId} className="h-full w-full" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-lg font-semibold text-slate-900">{row.label}</span>
                            <span className="block text-base text-slate-600">{row.wins}승 {row.losses}패 · {row.games}경기</span>
                          </span>
                          <span className="shrink-0 text-2xl font-semibold text-[#0071e3] font-numeric">{row.winRate}%</span>
                        </li>
                      ))}
                    </ul>
                  );
                })()}
              </div>
            </div>

            <details className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
              <summary className="keep-line min-h-12 px-3 py-3 text-lg font-semibold text-slate-900 cursor-pointer">사용법</summary>
              <ul className="px-3 pb-3 text-base text-slate-700 leading-snug list-disc pl-8 space-y-1">
                <li>전화번호로 계정을 만들고, 이름만 정하면 됩니다.</li>
                <li>나에서 친구를 모아 두면, 경기에서 바로 넣습니다.</li>
                <li>경기 만들기에서 경기를 고르고, 사람 모으는 방법을 고릅니다.</li>
                <li>사람에서 친구를 모으고, 4명이 되면 대진을 만듭니다.</li>
                <li>와이파이 표식은 전화번호로 연동된 사람입니다. 점수는 연동된 사람만 적습니다.</li>
                <li>점수에서 점수를 적고, 남은 경기가 0이면 순위가 확정됩니다.</li>
                <li>순위가 확정되면 성적 화면을 찍거나 카톡으로 보내면 됩니다.</li>
              </ul>
            </details>

            <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
              <div className="px-3 py-2 space-y-1">
                <h3 className="keep-line text-lg font-semibold text-slate-900 flex items-center gap-2">
                  <Mail size={22} strokeWidth={2.25} className="text-[#0071e3]" aria-hidden />
                  문의
                </h3>
                <a href={`mailto:${CONTACT_EMAIL}`} className="text-base text-[#0071e3] hover:underline break-all">
                  {CONTACT_EMAIL}
                </a>
              </div>
            </div>

            {loginGatePassed && isAdminUid(authUid) ? (
              <a
                href="/admin"
                className="keep-line flex min-h-12 items-center justify-center rounded-2xl border border-[#d7e0ec] bg-white px-4 py-3 text-lg font-semibold text-[#0071e3]"
              >
                관리
              </a>
            ) : null}

            {loginGatePassed ? (
              <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
                <div className="px-3 py-2 space-y-1">
                  <h3 className="keep-line text-lg font-semibold text-slate-900 flex items-center gap-2">
                    <UserRound size={22} strokeWidth={2.25} className="text-[#0071e3]" aria-hidden />
                    계정
                  </h3>
                  <p className="text-base text-slate-600 leading-snug">탈퇴하면 프로필, 경기 목록, 내가 만든 공유 경기가 삭제됩니다.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setWithdrawStep("ask");
                      setWithdrawCodeInput("");
                      setWithdrawError("");
                      withdrawConfirmationRef.current = null;
                      setShowWithdrawConfirm(true);
                    }}
                    className="w-full min-h-12 px-4 py-3 rounded-2xl text-lg font-medium bg-red-50 text-red-700 hover:bg-red-100 transition-colors btn-tap"
                  >
                    계정 탈퇴
                  </button>
                </div>
              </div>
            ) : null}

            {/* 프로필 수정 (경기 이사 섹션 하위 창) */}
            {(profileEditOpen || profileEditClosing) && (
        <div
          className="fixed inset-0 z-30 bg-[var(--background)] flex flex-col max-w-md mx-auto left-0 right-0 min-h-dvh"
          style={{
            animation: profileEditClosing
              ? "slideOutToLeftOverlay 0.25s cubic-bezier(0.32, 0.72, 0, 1) forwards"
              : "slideInFromLeftOverlay 0.3s cubic-bezier(0.32, 0.72, 0, 1) forwards",
          }}
          aria-modal="true"
          onTouchStart={(e) => e.stopPropagation()}
        >
          <header className="flex items-center gap-2 shrink-0 px-3 py-2 border-b border-[#d7e0ec] bg-white pt-[max(0.5rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={() => {
                setProfileEditOpen(false);
                setProfileEditClosing(false);
              }}
              className="keep-line flex items-center gap-1 px-2 py-1 rounded-xl text-base font-medium text-slate-700 hover:bg-slate-100 transition-colors btn-tap"
              aria-label="뒤로가기"
            >
              <ChevronLeft size={22} strokeWidth={2.25} aria-hidden />
              <span>뒤로</span>
            </button>
            <h2 className="keep-line text-lg font-semibold text-slate-800 flex-1 text-center pr-12">나를 꾸미기</h2>
          </header>
          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-hide-y px-2.5 py-1 space-y-1" data-scrollbar-hide style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}>
            <ProfileDecorateForm
              info={myInfo}
              phoneLabel={myInfo.phoneNumber ?? getCurrentPhoneUser()?.phoneNumber ?? ""}
              onChange={(next) => {
                setMyInfo(next);
                saveMyInfo(next);
              }}
              onError={(message) => {
                setLoginMessage(message);
                setTimeout(() => setLoginMessage(null), 3000);
              }}
            />
            <button
              type="button"
              onClick={uploadProfileToFirestore}
              className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition-colors btn-tap"
            >
              저장
            </button>
            {loginMessage && (
              <p className="text-base text-slate-600 mt-1 px-1">{loginMessage}</p>
            )}
          </div>
        </div>
            )}
          </div>
        )}
      </main>

      {/* 하단 네비 - 흰 카드, 선택 칸은 아이콘·글만 파랑 */}
      <nav className="shrink-0 bg-white border-t border-[#d7e0ec] flex justify-around gap-0 px-1 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => {
            if (!isProfileComplete) {
              setNavView("myinfo");
              setShareToast("이름을 저장하면 이용할 수 있습니다.");
              setTimeout(() => setShareToast(null), 3000);
              return;
            }
            setStartMethodModeId(null);
            setPasteModeId(null);
            setFormatIntroId(null);
            setNavView("setting");
          }}
          className={`flex flex-1 flex-col items-center gap-0.5 py-1 px-1 min-w-0 min-h-14 nav-tab btn-tap ${!isProfileComplete ? "opacity-60 text-[#9ca3af]" : ""} ${navView === "setting" ? "text-[#0071e3] font-semibold" : "text-[#6e6e73]"}`}
        >
          <span className={`flex h-10 w-14 items-center justify-center rounded-2xl ${navView === "setting" ? "bg-[#e8f1ff]" : ""}`}>
            <NavIconGameMode size={28} />
          </span>
          <span className="keep-line text-[0.95rem] font-medium leading-none">경기 만들기</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (!isProfileComplete) {
              setNavView("myinfo");
              setShareToast("이름을 저장하면 이용할 수 있습니다.");
              setTimeout(() => setShareToast(null), 3000);
              return;
            }
            setStartMethodModeId(null);
            setPasteModeId(null);
            setFormatIntroId(null);
            setNavView("record");
            setSelectedGameId(null);
          }}
          className={`flex flex-1 flex-col items-center gap-0.5 py-1 px-1 min-w-0 min-h-14 nav-tab btn-tap ${!isProfileComplete ? "opacity-60 text-[#9ca3af]" : ""} ${navView === "record" ? "text-[#0071e3] font-semibold" : "text-[#6e6e73]"}`}
        >
          <span className={`flex h-10 w-14 items-center justify-center rounded-2xl ${navView === "record" ? "bg-[#e8f1ff]" : ""}`}>
            <NavIconGameList size={28} />
          </span>
          <span className="keep-line text-[0.95rem] font-medium leading-none">내 경기</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setStartMethodModeId(null);
            setPasteModeId(null);
            setFormatIntroId(null);
            setNavView("myinfo");
          }}
          className={`relative flex flex-1 flex-col items-center gap-0.5 py-1 px-1 min-w-0 min-h-14 nav-tab btn-tap ${navView === "myinfo" ? "text-[#0071e3] font-semibold" : "text-[#6e6e73]"}`}
        >
          <span className={`flex h-10 w-14 items-center justify-center rounded-2xl ${navView === "myinfo" ? "bg-[#e8f1ff]" : ""}`}>
            <NavIconMyInfo size={28} filled={isProfileComplete} />
          </span>
          <span className="keep-line text-[0.95rem] font-medium leading-none">나</span>
        </button>
      </nav>

      {formatExampleId && (() => {
        const mode = GAME_MODES.find((m) => m.id === formatExampleId) ?? GAME_MODES[0];
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={() => setFormatExampleId(null)}>
            <div className="bg-white rounded-3xl max-w-sm w-full p-3 space-y-1" onClick={(e) => e.stopPropagation()}>
              <p className="text-lg font-semibold text-slate-800">{mode.label} 예시</p>
              <p className="text-base text-slate-600">{mode.minPlayers}-{mode.maxPlayers}명, {mode.summary}</p>
              {mode.id === "individual" ? (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-base text-slate-600">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="border border-slate-200 px-2 py-0">인원</th>
                        <th className="border border-slate-200 px-2 py-0">총</th>
                        <th className="border border-slate-200 px-2 py-0">인당</th>
                        <th className="border border-slate-200 px-2 py-0">코트</th>
                        <th className="border border-slate-200 px-2 py-0">소요</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: mode.maxPlayers - mode.minPlayers + 1 }, (_, i) => mode.minPlayers + i).map((n) => {
                        const total = getTargetTotalGames(n);
                        const perPerson = total > 0 && n > 0 ? Math.round((total * 4) / n) : 0;
                        const maxCourts = getMaxCourts(n);
                        const durationLabel = formatEstimatedDuration(Math.ceil((total * MINUTES_PER_21PT_GAME) / maxCourts));
                        return (
                          <tr key={n}>
                            <td className="border border-slate-200 px-2 py-0 text-center">{n}</td>
                            <td className="border border-slate-200 px-2 py-0 text-center">{total}</td>
                            <td className="border border-slate-200 px-2 py-0 text-center">{perPerson}</td>
                            <td className="border border-slate-200 px-2 py-0 text-center">{maxCourts}</td>
                            <td className="border border-slate-200 px-2 py-0 text-center">{durationLabel}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-base text-slate-500">이 방식은 준비 중입니다.</p>
              )}
              <button type="button" onClick={() => setFormatExampleId(null)} className="w-full py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700">닫기</button>
            </div>
          </div>
        );
      })()}
      {formatIntroId && (() => {
        const mode = GAME_MODES.find((m) => m.id === formatIntroId) ?? GAME_MODES[0];
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={() => setFormatIntroId(null)}>
            <div className="bg-white rounded-3xl max-w-sm w-full p-3 space-y-1" onClick={(e) => e.stopPropagation()}>
              <p className="text-lg font-semibold text-slate-800">{mode.label}</p>
              <p className="text-base text-slate-600 leading-tight">
                {mode.id === "individual"
                  ? "파트너와 상대를 경기마다 바꿔 가며, 참가자는 모두 같은 경기 수로 진행합니다. 만든 뒤 사람을 모으고, 인원이 되면 대진을 만듭니다."
                  : "이 방식은 준비 중입니다. 지금은 다인 순환전으로 경기를 만들 수 있습니다."}
              </p>
              <button type="button" onClick={() => setFormatIntroId(null)} className="w-full py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700">닫기</button>
            </div>
          </div>
        );
      })()}
      {pasteModeId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={() => setPasteModeId(null)}>
          <div className="bg-white rounded-t-3xl max-w-md w-full p-3 space-y-2" onClick={(e) => e.stopPropagation()}>
            <p className="text-lg font-semibold text-slate-800 text-center">명단 붙여 넣기</p>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={"1. 김민수\n2. 이영희"}
              aria-label="붙여 넣을 명단"
              className="w-full min-h-32 px-3 py-2 rounded-xl border border-slate-200 text-base"
            />
            <p className="text-base text-slate-500">읽은 이름 {parseRosterText(pasteText).length}명</p>
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => addGameToRecord(pasteModeId, "paste", parseRosterText(pasteText))}
              className="w-full py-2 rounded-xl text-base font-semibold text-white bg-[#0071e3] btn-tap"
            >
              이 명단으로 만들기
            </button>
            <button type="button" onClick={() => setPasteModeId(null)} className="w-full py-1 rounded-xl text-base bg-slate-100 text-slate-700">닫기</button>
          </div>
        </div>
      )}
      {friendPickerOpen && (
        <FriendPicker
          friends={myInfo.friends ?? []}
          recent={recentPeopleFromGames(myInfo.name.trim())}
          takenNames={members.map((m) => m.name)}
          onClose={() => setFriendPickerOpen(false)}
          onConfirm={(picked) => {
            addFriendsToRoster(picked);
            setFriendPickerOpen(false);
          }}
        />
      )}
      {startMethodModeId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={() => setStartMethodModeId(null)}>
          <div className="bg-white rounded-t-3xl max-w-md w-full p-3 space-y-1" onClick={(e) => e.stopPropagation()}>
            <p className="text-lg font-semibold text-slate-800 text-center">
              {(GAME_MODES.find((m) => m.id === startMethodModeId) ?? GAME_MODES[0]).label}
            </p>
            <p className="text-base text-slate-600 text-center">사람 모으는 방법</p>
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => addGameToRecord(startMethodModeId, "court")}
              className="w-full py-2 rounded-2xl text-left px-3 bg-[#f7faff] border border-[#e8eef6] btn-tap"
            >
              <p className="text-base font-semibold text-slate-800">코트에서 바로 시작</p>
              <p className="text-base text-slate-500">경기를 열고, 나와 친구를 넣은 뒤 대진을 만듭니다.</p>
            </button>
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => {
                setPasteModeId(startMethodModeId);
                setStartMethodModeId(null);
                setPasteText("");
              }}
              className="w-full py-2 rounded-2xl text-left px-3 bg-[#f7faff] border border-[#e8eef6] btn-tap"
            >
              <p className="text-base font-semibold text-slate-800">명단 붙여 넣기</p>
              <p className="text-base text-slate-500">단톡 명단을 붙여 넣어 바로 모읍니다.</p>
            </button>
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => addGameToRecord(startMethodModeId, "signup")}
              className="w-full py-2 rounded-2xl text-left px-3 bg-[#f7faff] border border-[#e8eef6] btn-tap"
            >
              <p className="text-base font-semibold text-slate-800">신청 받아 모으기</p>
              <p className="text-base text-slate-500">빈 자리를 열고, 사람들이 눌러 참가합니다.</p>
            </button>
            <button type="button" onClick={() => setStartMethodModeId(null)} className="w-full py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700">닫기</button>
          </div>
        </div>
      )}
      {/* 경기 생성 전 확인 모달 */}
      {shareToast && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[60] px-3 py-1 rounded-xl bg-slate-800 text-white text-base shadow-lg animate-scale-in" role="status">
          {shareToast}
        </div>
      )}
      {showRegenerateConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 animate-fade-in" aria-modal="true" role="alertdialog" aria-labelledby="regenerate-confirm-title">
          <div
            className="bg-white rounded-3xl shadow-[0_12px_32px_rgba(47,91,160,0.16)] border border-[#e8eef6] max-w-sm w-full p-2 space-y-1 animate-scale-in"
            onTouchStart={(e) => { overlayTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              const dy = e.changedTouches[0].clientY - overlayTouchStartRef.current.y;
              const dx = e.changedTouches[0].clientX - overlayTouchStartRef.current.x;
              if (dy > 50 && Math.abs(dy) > Math.abs(dx)) setShowRegenerateConfirm(false);
            }}
          >
            <p id="regenerate-confirm-title" className="text-base text-slate-700 leading-tight">
              {hasSavedScore
                ? "점수가 있는 경기는 그대로 두고, 아직 안 친 경기만 다시 만듭니다. 계속할까요?"
                : "대진을 다시 만들면 지금 대진이 바뀝니다. 계속할까요?"}
            </p>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setShowRegenerateConfirm(false)}
                className="px-3 py-1 rounded-xl text-base font-medium text-slate-700 bg-slate-100 hover:bg-slate-200"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  doMatch();
                  setShowRegenerateConfirm(false);
                }}
                className="px-3 py-1 rounded-xl text-base font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed]"
              >
                계속
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-slate-500 text-base">로딩 중...</div>}>
      <GameView gameId={null} />
    </Suspense>
  );
}
