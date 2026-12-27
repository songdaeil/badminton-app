"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { clearAccountStorage, DEFAULT_GAME_SETTINGS, DEFAULT_MYINFO, gameAccount, loadGameList, saveMyInfo, selectGameAccount } from "@/lib/game-storage";
import type { GameData, GameSettings, MyInfo, StartMethod } from "@/lib/game-storage";
import { editGame, forgetGame, hasPending, readLocalGame as loadGame } from "@/lib/game-pending";
import { drawVersion, memberLimit, nameKey, scoreVersion } from "@/lib/game-edit";
import { parseRosterText } from "@/lib/roster-text";
import { ensureFirebase, getAuthInstance } from "@/lib/firebase";
import { getCurrentUserUid, getRemoteProfile, setRemoteProfile } from "@/lib/profile-sync";
import { deleteCurrentAccount } from "@/lib/account";
import { addSharedGame, enrollSharedGame, getSharedGame, isSyncAvailable, leaveGame } from "@/lib/sync";
import { KAKAO_NICKNAME_KEY, KAKAO_PHOTO_KEY, signOutKakao, startKakaoLogin } from "@/lib/kakao-auth";
import { onAuthStateChanged } from "firebase/auth";
import type { FriendPerson, Member, Match } from "./types";
import { NavIconGameList, NavIconGameMode, NavIconMyInfo } from "./components/nav-icons";
import { useGameListSync } from "@/app/hooks/useGameListSync";
import { buildRankingFromMatchesOnly, gameHasRecordedScore, isFinishedScore, isRankingConfirmed, isValidScoreLimit, matchPlayersOnRoster, matchScoreSaveError, maxEnterableScore, remainingMatchCount, rosterOutOfSyncWithDraw } from "@/lib/match-stats";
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
  MINUTES_PER_21PT_GAME,
  TIME_OPTIONS_30MIN,
} from "@/lib/game-mode-utils";
import { LOGIN_GATE_KEY, PENDING_SHARE_KEY, PROFILE_UPLOADED_KEY, HAD_PHONE_LOGIN_KEY, HAD_LOGIN_KEY, CONTACT_EMAIL } from "@/app/constants";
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

function shareLinkCopiedMessage(data: GameData): string {
  if (gameHasRecordedScore(data.matches)) {
    return "카톡에 붙여 넣어 보내 주세요. 받은 사람은 목록에 넣고 볼 수 있습니다.";
  }
  if (data.startMethod === "signup") return "링크를 복사했습니다. 빈 자리를 눌러 참가할 수 있습니다.";
  if ((data.matches ?? []).length > 0) {
    return "카톡에 붙여 넣어 보내 주세요. 받은 사람은 명단에 들어가고, 대진에 넣으려면 대진을 다시 만들어야 합니다.";
  }
  return "카톡에 붙여 넣어 보내 주세요. 받은 사람은 명단과 목록에 들어갑니다.";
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

function makeMember(name: string, gender: "M" | "F", linkedUid?: string): Member {
  return { id: createId(), name: name.trim(), gender, wins: 0, losses: 0, pointDiff: 0, linkedUid };
}

type ScoreInput = { s1: string; s2: string; expected: string };
function scoreDraft(match: Match): ScoreInput {
  return {
    s1: match.score1 == null ? "" : String(match.score1),
    s2: match.score2 == null ? "" : String(match.score2),
    expected: scoreVersion(match),
  };
}

function recentPeopleFromGames(excludeName: string): FriendPerson[] {
  const out: FriendPerson[] = [];
  const seen = new Set<string>();
  for (const id of loadGameList()) {
    for (const member of loadGame(id).members ?? []) {
      const name = member.name?.trim();
      if (!name || name === excludeName || seen.has(name)) continue;
      seen.add(name);
      out.push({ id: member.id, name, gender: member.gender });
    }
  }
  return out;
}

function GameView({ gameId }: { gameId: string | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [scoreInputs, setScoreInputs] = useState<Record<string, ScoreInput>>({});
  const [editingScoreMatchId, setEditingScoreMatchId] = useState<string | null>(null);
  const [historyMatchId, setHistoryMatchId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const [shareFallback, setShareFallback] = useState("");
  const [profileDraft, setProfileDraft] = useState<MyInfo>({ ...DEFAULT_MYINFO });
  const [formatExampleId, setFormatExampleId] = useState<string | null>(null);
  const [formatIntroId, setFormatIntroId] = useState<string | null>(null);
  const [startMethodModeId, setStartMethodModeId] = useState<string | null>(null);
  const [pasteModeId, setPasteModeId] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [friendPickerOpen, setFriendPickerOpen] = useState(false);
  const [listFilter, setListFilter] = useState<"all" | "mine" | "joined">("all");
  /** 카카오로 로그인한 Firebase 세션이 있을 때만 true. 세션 깃발이 아니라 Auth 상태가 기준 */
  const [loginGatePassed, setLoginGatePassed] = useState(false);
  /** Firebase Auth 첫 응답 전에는 계정 만들기 화면을 보여 주지 않음 */
  const [authReady, setAuthReady] = useState(false);
  const [hadLogin, setHadLogin] = useState(false);
  const [kakaoBusy, setKakaoBusy] = useState(false);
  const [kakaoError, setKakaoError] = useState("");
  /** 경기 생성과 명단 참가에는 연결이 필요하다. 기존 경기 편집은 기기에 보관한다. */
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  /** 로그인한 사용자 UID (프로필 Firestore 동기화용) */
  const [authUid, setAuthUid] = useState<string | null>(null);
  /** 이 uid의 서버 프로필이 있을 때만 true. 기기 깃발을 쓰지 않아 이전 계정과 섞이지 않음 */
  const [hasUploadedProfileAfterLogin, setHasUploadedProfileAfterLogin] = useState(false);
  /** 서버 프로필 조회가 끝나기 전에는 온보딩을 보여주지 않음 (재방문 시 빈 폼이 깜빡이지 않게) */
  const [profileCheckDone, setProfileCheckDone] = useState(false);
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
  /** 앱 기준 나의 정보 (로그인) - 로컬 저장 */
  const [myInfo, setMyInfo] = useState<MyInfo>(() => ({ ...DEFAULT_MYINFO }));
  /** 경기 목록에서 이름 클릭 시 하이라이트할 멤버 id (파트너/상대 직관 확인용) */
  const [highlightMemberId, setHighlightMemberId] = useState<string | null>(null);
  /** 카카오 로그인 진행 중 / 메시지 */
  /** 나의 정보에서 로그아웃 등 안내 메시지 (잠깐 표시) */
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  /** 나의 프로필: 상세 수정 폼 열림 여부 */
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  /** 프로필 수정 창 퇴장 애니메이션 재생 중 (좌→우 슬라이드 아웃 후 언마운트) */
  const [profileEditClosing, setProfileEditClosing] = useState(false);
  /** 경기 생성 전 확인 모달 (종료/진행 중인 경기 있을 때) */
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [showWithdrawConfirm, setShowWithdrawConfirm] = useState(false);
  const [withdrawStep, setWithdrawStep] = useState<"ask" | "verifying">("ask");
  const [withdrawError, setWithdrawError] = useState("");
  const [detailStep, setDetailStep] = useState<"people" | "draw" | "score" | "result">("people");
  const [finishedRosterOpen, setFinishedRosterOpen] = useState(false);
  const [joinLinkOpen, setJoinLinkOpen] = useState(false);
  const [joinLinkInput, setJoinLinkInput] = useState("");
  const autoOpenedGameRef = useRef(false);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const toast = useCallback((message: string) => {
    setShareToast(message);
    setTimeout(() => setShareToast(current => current === message ? null : current), 4200);
  }, []);
  const { refreshListFromRemote, trackGame, listReady } = useGameListSync(
    authUid,
    useCallback(({ id, message, deleted }) => {
      if (deleted) setSelectedGameId(current => current === id ? null : current);
      if (message) toast(message);
      setListRefreshKey(k => k + 1);
    }, [toast])
  );

  const openGame = useCallback((id: string) => {
    autoOpenedGameRef.current = true;
    setEditingScoreMatchId(null);
    setHistoryMatchId(null);
    setScoreInputs({});
    setHighlightMemberId(null);
    setFinishedRosterOpen(false);
    setDetailStep(detailStepForGame(loadGame(id)));
    setNavView("record");
    setSelectedGameId(id);
  }, []);
  /** 오버레이(도움말·확인 모달) 스와이프 제스처용 */
  const overlayTouchStartRef = useRef({ x: 0, y: 0 });
  /** 본문 스크롤 영역 (당겨서 새로고침·백키 처리용) */
  const mainRef = useRef<HTMLElement | null>(null);
  /** 당겨서 새로고침: 터치 시작 시 Y·scrollTop, 터치 중 최대 당긴 거리 */
  const pullRef = useRef({ startY: 0, startScrollTop: 0, maxPull: 0 });
  /** 경기 방식 섹션 재렌더 트리거 */
  const [settingRefreshKey, setSettingRefreshKey] = useState(0);
  const effectiveGameId = selectedGameId;
  const currentGame = loadGame(effectiveGameId);
  const { members, matches } = currentGame;
  const gameName = currentGame.gameName ?? "";
  const gameSettings = currentGame.gameSettings ?? DEFAULT_GAME_SETTINGS;
  const gameModeId = currentGame.gameMode ?? GAME_MODES[0].id;
  const gameStartMethod = currentGame.startMethod ?? "court";
  const signupSlots = memberLimit(currentGame);
  const signupOpen = currentGame.signupOpen === true;
  const selectedPlayingMatchIds = currentGame.playingMatchIds ?? [];
  const isGameOwner = Boolean(authUid && authUid === currentGame.createdByUid);
  const isGameSummaryEditable = isGameOwner;
  const me = members.find(m => authUid && m.linkedUid === authUid);
  const isOnRoster = Boolean(me);
  const canManageGame = isGameOwner || isOnRoster;
  const hasSavedScore = gameHasRecordedScore(matches);
  const rosterOutOfSync = rosterOutOfSyncWithDraw(members, matches);
  const canRecordScores = canManageGame && !rosterOutOfSync;
  const sameName = members.find(m => nameKey(m.name) === nameKey(myInfo.name));
  const canJoin = !isOnRoster && !hasSavedScore && (gameStartMethod !== "signup" || signupOpen)
    && (sameName ? !sameName.linkedUid : members.length < signupSlots);
  const changeSettings = (fields: Partial<GameSettings>) => {
    if (selectedGameId) editGame(selectedGameId, { kind: "settings", fields });
  };
  const remainingGames = remainingMatchCount(matches);
  const rankingConfirmed = isRankingConfirmed(members, matches);
  const gameMode = GAME_MODES.find((m) => m.id === gameModeId) ?? GAME_MODES[0];
  /** 테이블 내 직접입력 행: 새 참가자 입력값 */
  const [newMemberName, setNewMemberName] = useState("");
  const [newMemberGender, setNewMemberGender] = useState<"M" | "F">("M");

  const processShareAndOpenDetail = useCallback(async (share: string) => {
    if (!authUid) return;
    try {
      const remote = await getSharedGame(share);
      if (authUid !== gameAccount()) return;
      if (!remote) {
        toast("경기를 불러오지 못했습니다. 링크와 네트워크를 확인해 주세요.");
        return;
      }
      await enrollSharedGame(authUid, { id: share, shareId: share });
      if (authUid !== gameAccount()) return;
      trackGame(remote);
      const alreadyJoined = remote.members.some(m => m.linkedUid === authUid);
      const existing = remote.members.find(m => nameKey(m.name) === nameKey(myInfo.name));
      if (!alreadyJoined) {
        if (gameHasRecordedScore(remote.matches) && remote.createdByUid !== authUid) {
          toast("점수 기록이 시작되어 보기만 가능합니다.");
        } else if (existing) {
          toast(existing.linkedUid ? "같은 이름이 이미 연결돼 있습니다." : "사람 탭에서 본인 이름을 확인하고 연결하세요.");
        } else if (remote.members.length >= memberLimit(remote)) {
          toast("참가 정원이 찼습니다. 경기는 볼 수 있습니다.");
        } else if (remote.startMethod === "signup") {
          toast(remote.signupOpen ? "빈 자리를 눌러 참가하세요." : "참가 신청이 마감되었습니다.");
        } else if (remote.createdByUid !== authUid) {
          editGame(share, { kind: "join", member: makeMember(myInfo.name, myInfo.gender, authUid) });
        }
      }
      openGame(share);
      router.replace("/", { scroll: false });
    } catch {
      if (authUid === gameAccount()) toast("경기를 목록에 넣지 못했습니다. 다시 시도해 주세요.");
    }
  }, [authUid, myInfo.name, myInfo.gender, trackGame, toast, openGame, router]);

  /** 공유 링크(?share=...): 카카오 로그인·프로필이 끝날 때까지 보관만. 인증을 건너뛰지 않음 */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const share = searchParams.get("share");
    if (!share) return;
    sessionStorage.setItem(PENDING_SHARE_KEY, share);
  }, [searchParams]);

  /** 루트(/)에서 view=record 로 들어온 경우(공유 링크 등): 경기 목록 탭 표시 후 URL 정리. selectedGameId는 건드리지 않음(공유 링크로 상세 진입 시 유지) */
  useEffect(() => {
    if (typeof window === "undefined" || gameId != null) return;
    if (searchParams.get("view") !== "record") return;
    queueMicrotask(() => setNavView("record"));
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

  /** 카카오 로그인 세션만 인정한다. */
  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;
    if (typeof window !== "undefined") {
      setHadLogin(localStorage.getItem(HAD_LOGIN_KEY) === "1" || localStorage.getItem(HAD_PHONE_LOGIN_KEY) === "1");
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
        const uid = user?.uid ?? null;
        const kakaoAccount = Boolean(uid && uid.startsWith("kakao_"));
        const nextUid = kakaoAccount ? uid : null;
        if (gameAccount() !== nextUid) {
          selectGameAccount(nextUid);
          autoOpenedGameRef.current = false;
          setSelectedGameId(null);
          setListMenuOpenId(null);
          setScoreInputs({});
          setProfileEditOpen(false);
          setNewMemberName("");
          setPasteText("");
          setJoinLinkInput("");
          setJoinLinkOpen(false);
          setPasteModeId(null);
          setStartMethodModeId(null);
          setFriendPickerOpen(false);
          setShowRegenerateConfirm(false);
          setShareFallback("");
          setShareToast(null);
          setProfileDraft({ ...DEFAULT_MYINFO });
          setProfileCheckDone(false);
          setHasUploadedProfileAfterLogin(false);
          setMyInfo({ ...DEFAULT_MYINFO, uid: nextUid ?? undefined });
        }
        if (user && !kakaoAccount) {
          signOutKakao().catch(() => {});
          setAuthUid(null);
          setLoginGatePassed(false);
          setHasUploadedProfileAfterLogin(false);
          return;
        }
        setAuthUid(kakaoAccount ? uid : null);
        setLoginGatePassed(kakaoAccount);
        if (kakaoAccount && typeof window !== "undefined") {
          localStorage.setItem(HAD_LOGIN_KEY, "1");
          setHadLogin(true);
        }
        if (!kakaoAccount) {
          setHasUploadedProfileAfterLogin(false);
          setProfileCheckDone(false);
          const cleared = { ...DEFAULT_MYINFO };
          setMyInfo(cleared);
          return;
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
    if (!authUid || !loginGatePassed) return;
    let cancelled = false;
    getRemoteProfile(authUid)
      .then((remote) => {
        if (cancelled || gameAccount() !== authUid) return;
        if (remote) {
          const withUid: MyInfo = {
            ...DEFAULT_MYINFO,
            ...remote,
            uid: authUid,
          };
          if (!withUid.name) withUid.name = "";
          if (!withUid.gender) withUid.gender = "M";
          setMyInfo(withUid);
          saveMyInfo(withUid);
          setHasUploadedProfileAfterLogin(true);
        } else {
          setMyInfo((prev) => {
            const keepDraft = prev.uid === authUid && Boolean(prev.name?.trim());
            const nickname = typeof window !== "undefined" ? sessionStorage.getItem(KAKAO_NICKNAME_KEY) ?? "" : "";
            const photo = typeof window !== "undefined" ? sessionStorage.getItem(KAKAO_PHOTO_KEY) ?? "" : "";
            const next: MyInfo = keepDraft
              ? { ...prev, uid: authUid }
              : {
                  ...DEFAULT_MYINFO,
                  uid: authUid,
                  name: nickname,
                  profileImageUrl: photo || undefined,
                };
            saveMyInfo(next);
            return next;
          });
          setHasUploadedProfileAfterLogin(false);
        }
      })
      .catch(() => {
        if (!cancelled) setHasUploadedProfileAfterLogin(false);
      })
      .finally(() => {
        if (!cancelled) setProfileCheckDone(true);
      });
    return () => { cancelled = true; };
  }, [authUid, loginGatePassed]);

  /** 프로필 필수 항목 유무 (동기화 후 사용자가 지워도 검사) */
  const hasRequiredProfileFields = (): boolean => {
    return Boolean(myInfo.name?.trim());
  };
  /** 업로드까지 했고, 현재 프로필에 필수 항목이 모두 있으면 완성 (아이콘 채움·경기 방식/목록 이용 가능) */
  const isProfileComplete = hasUploadedProfileAfterLogin && hasRequiredProfileFields();

  useEffect(() => {
    if (!loginGatePassed || !isProfileComplete || typeof window === "undefined") return;
    const pending = sessionStorage.getItem(PENDING_SHARE_KEY);
    if (!pending) return;
    autoOpenedGameRef.current = true;
    sessionStorage.removeItem(PENDING_SHARE_KEY);
    void processShareAndOpenDetail(pending);
  }, [loginGatePassed, isProfileComplete, processShareAndOpenDetail]);

  useEffect(() => {
    if (!listReady || !isProfileComplete || autoOpenedGameRef.current) return;
    if (sessionStorage.getItem(PENDING_SHARE_KEY)) return;
    const ids = loadGameList();
    autoOpenedGameRef.current = true;
    const target = gameId && ids.includes(gameId) ? gameId : pickCurrentActionGameId(ids, loadGame);
    if (target) queueMicrotask(() => {
      if (authUid === gameAccount()) openGame(target);
    });
  }, [authUid, listReady, isProfileComplete, listRefreshKey, gameId, openGame]);
  /** 현재 탭 섹션 새로고침 (당겨서 새로고침 시 호출) */
  const doSectionRefresh = useCallback(() => {
    if (navView === "setting") setSettingRefreshKey((k) => k + 1);
    else if (navView === "record") refreshListFromRemote();
    else if (navView === "myinfo" && authUid) {
      getRemoteProfile(authUid).then((remote) => {
        if (authUid !== gameAccount() || !remote) return;
        const withUid = { ...remote, uid: authUid } as MyInfo;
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
  useEffect(() => {
    backKeyStateRef.current = { selectedGameId, profileEditOpen, profileEditClosing, showRegenerateConfirm, showGameModeHelp, showRecordHelp, startMethodModeId, pasteModeId, formatIntroId };
  }, [selectedGameId, profileEditOpen, profileEditClosing, showRegenerateConfirm, showGameModeHelp, showRecordHelp, startMethodModeId, pasteModeId, formatIntroId]);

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
    const toSave = { ...(profileEditOpen ? profileDraft : myInfo), uid };
    toSave.name = toSave.name.trim();
    if (!toSave.name) {
      setLoginMessage("이름을 입력해 주세요.");
      setTimeout(() => setLoginMessage(null), 3000);
      return;
    }
    const ok = await setRemoteProfile(uid, toSave);
    if (uid !== gameAccount()) return;
    if (ok) {
      setProfileEditOpen(false);
      setMyInfo(toSave);
      saveMyInfo(toSave);
      setHasUploadedProfileAfterLogin(true);
      setLoginMessage("저장했습니다.");
      setTimeout(() => setLoginMessage(null), 3000);
    } else {
      setLoginMessage("저장에 실패했습니다.");
      setTimeout(() => setLoginMessage(null), 3000);
    }
  }, [myInfo, profileDraft, profileEditOpen]);

  const handleSignOut = useCallback(async () => {
    await signOutKakao();
    const cleared = { ...DEFAULT_MYINFO };
    setMyInfo(cleared);
    selectGameAccount(null);
    setSelectedGameId(null);
    sessionStorage.removeItem(PENDING_SHARE_KEY);
    sessionStorage.removeItem(KAKAO_NICKNAME_KEY);
    sessionStorage.removeItem(KAKAO_PHOTO_KEY);
    setHasUploadedProfileAfterLogin(false);
    setProfileCheckDone(false);
    setLoginGatePassed(false);
    setAuthUid(null);
    setKakaoError("");
  }, []);

  /** 경기 생성 후 목록에 추가. 서버(sharedGames) 저장 성공 시에만 목록에 반영. 로그인·네트워크 필수. 오프라인 미지원. */
  const addGameToRecord = async (modeId: string, startMethod: StartMethod = "court", pasteNames: string[] = []) => {
    if (creatingRef.current) return;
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
    const names = pasteNames.map(n => n.trim()).filter(Boolean);
    if (names.length > mode.maxPlayers) {
      toast(`최대 ${mode.maxPlayers}명까지 만들 수 있습니다. 명단을 확인하세요.`);
      return;
    }
    if (startMethod === "paste" && names.length === 0) {
      setShareToast("붙여 넣은 명단에서 이름을 찾지 못했습니다.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const defaultScore = mode.defaultScoreLimit ?? 21;
    const meName = myInfo.name.trim();
    const now = new Date();
    const slots = startMethod === "signup" ? Math.min(8, mode.maxPlayers) : mode.maxPlayers;
    const meMember = meName ? makeMember(meName, myInfo.gender, creatorUid) : null;
    const pastedMembers = names.map(name => makeMember(name, "M"));
    let startMembers: Member[] = [];
    let meId: string | null = null;
    if (startMethod === "paste") {
      startMembers = pastedMembers;
      if (meMember) {
        const mine = startMembers.findIndex(m => nameKey(m.name) === nameKey(meName));
        if (mine >= 0) {
          startMembers[mine] = { ...startMembers[mine], gender: meMember.gender, linkedUid: creatorUid };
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
    };
    creatingRef.current = true;
    setCreating(true);
    try {
      const id = await addSharedGame(payload);
      if (creatorUid !== gameAccount()) return;
      if (!id) {
        toast("경기를 저장하지 못했습니다. 네트워크를 확인하세요.");
        return;
      }
      trackGame({ ...payload, shareId: id });
      openGame(id);
      setStartMethodModeId(null);
      setPasteModeId(null);
      setPasteText("");
      toast(!meId ? "만든이가 경기 진행과 점수를 기록할 수 있습니다." :
        startMethod === "signup" ? "빈 자리를 눌러 참가할 수 있습니다." : "경기를 만들었습니다. 친구를 넣거나 카톡으로 보내세요.");
      try {
        await enrollSharedGame(creatorUid, { id, shareId: id });
      } catch {
        if (creatorUid === gameAccount()) refreshListFromRemote();
      }
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const handleDeleteCard = async (id: string) => {
    if (!authUid || !navigator.onLine) return toast("네트워크 연결을 확인하세요.");
    const data = loadGame(id);
    if (!data.shareId) return;
    if (hasPending(id)) return toast("저장이 완료된 뒤 다시 시도하세요.");
    const owner = data.createdByUid === authUid;
    try {
      await leaveGame(authUid, data.shareId, owner, data.members.some(m => m.linkedUid === authUid));
      if (authUid !== gameAccount()) return;
      forgetGame(id);
      setListMenuOpenId(null);
      refreshListFromRemote();
    } catch {
      toast(owner ? "경기를 삭제하지 못했습니다." : "이 경기에서 나가지 못했습니다. 다시 시도해 주세요.");
    }
  };

  const handleShareCard = async (id: string) => {
    const data = loadGame(id);
    if (!data.shareId) return toast("공유할 경기 정보를 찾지 못했습니다.");
    const url = `${window.location.origin}/?share=${encodeURIComponent(data.shareId)}`;
    setListMenuOpenId(null);
    try {
      await navigator.clipboard.writeText(url);
      toast(shareLinkCopiedMessage(data));
    } catch {
      setShareFallback(url);
    }
  };

  /** 경기 방식에서 선정한 로직으로만 경기 생성. 생성 직후 즉시 저장·공유 반영하여 첫 진입 시에도 경기 현황 유지. */
  const doMatch = () => {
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
    if (!editGame(effectiveGameId, { kind: "draw", basedOn: drawVersion(currentGame), matches: newMatches })) return;
    setScoreInputs({});
    setEditingScoreMatchId(null);
    setDetailStep("score");
  };

  const scoreLimit = maxEnterableScore(gameSettings.scoreLimit);
  const hasLegacyScores = matches.some(m => isFinishedScore(m) && Math.max(m.score1 ?? 0, m.score2 ?? 0) !== scoreLimit);

  const saveResult = (matchId: string) => {
    const input = scoreInputs[matchId];
    if (!input) return toast("양쪽 점수를 입력해 주세요.");
    if (input.s1.trim() === "" || input.s2.trim() === "") {
      setShareToast("양쪽 점수를 입력해 주세요.");
      setTimeout(() => setShareToast(null), 3000);
      return;
    }
    const s1 = Number(input.s1);
    const s2 = Number(input.s2);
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
    if (!canRecordScores) return toast("명단과 대진을 확인해 주세요.");
    const ok = editGame(effectiveGameId, {
      kind: "score", matchId, expected: input.expected, score1: s1, score2: s2,
      record: { at: new Date().toISOString(), by: me?.id ?? "", savedByName: myInfo.name.trim() },
    });
    clearScoreDraft(matchId);
    if (!ok) return;
    const { matches: nextMatches } = loadGame(effectiveGameId);
    const remainingAfterSave = nextMatches.filter(m => !isFinishedScore(m));
    if (isRankingConfirmed(members, nextMatches)) {
      setDetailStep("result");
    } else {
      const nextMatch = remainingAfterSave.find(m => matchPlayersOnRoster(m, members));
      if (nextMatch) {
        requestAnimationFrame(() => {
          document.getElementById(`match-${nextMatch.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    }
  };

  function clearScoreDraft(matchId: string) {
    setScoreInputs(prev => {
      const next = { ...prev };
      delete next[matchId];
      return next;
    });
    setEditingScoreMatchId(null);
  }

  function updateScoreInput(match: Match, side: "s1" | "s2", value: string) {
    setScoreInputs(prev => ({
      ...prev,
      [match.id]: { ...(prev[match.id] ?? scoreDraft(match)), [side]: value },
    }));
  }

  const addMember = (name: string, gender: "M" | "F") =>
    effectiveGameId && editGame(effectiveGameId, { kind: "add", people: [makeMember(name, gender)] });

  const addFriendsToRoster = (picked: FriendPerson[]) => {
    if (!effectiveGameId) return;
    editGame(effectiveGameId, { kind: "add", people: picked.map(p => makeMember(p.name, p.gender)) });
  };

  const addMemberAsMe = () => {
    if (!effectiveGameId || !authUid || !canJoin) return;
    if (sameName && !window.confirm(`명단에 있는 ‘${sameName.name}’ 님이 본인인가요? 확인하면 이 계정과 연결합니다.`)) return;
    editGame(effectiveGameId, {
      kind: "join", member: makeMember(myInfo.name, myInfo.gender, authUid), claimId: sameName?.id,
    });
  };

  const removeMember = (memberId: string) => {
    if (effectiveGameId) editGame(effectiveGameId, { kind: "remove", memberId });
  };

  const ranking = buildRankingFromMatchesOnly(matches).filter(p => members.some(m => m.id === p.id));

  const playingMatchIdsSet = new Set(selectedPlayingMatchIds);
  const playingMatches = matches.filter(m => playingMatchIdsSet.has(m.id) && !isFinishedScore(m));
  const playerIds = (m: Match) => [...m.team1.players, ...m.team2.players].map(p => p.id);
  const playingIds = new Set(playingMatches.flatMap(playerIds));
  const playableMatches = matches.filter(m => !isFinishedScore(m) &&
    matchPlayersOnRoster(m, members) && playerIds(m).every(id => !playingIds.has(id)));
  const playableMatchIdsSet = new Set(playableMatches.map(m => m.id));

  /**
   * 진행 토글: 한 사람은 한 경기에만 진행으로 있을 수 있음 (중복 불가).
   * 새로 진행에 넣을 때, 이미 진행인 경기 중 이 경기와 선수가 겹치면 해당 경기는 진행에서 제거.
   */
  const togglePlayingMatch = (matchId: string) => {
    if (!effectiveGameId || !canRecordScores) return;
    editGame(effectiveGameId, {
      kind: "play", matchId, playing: !playingMatchIdsSet.has(matchId), at: new Date().toISOString(),
    });
  };

  if (!authReady) {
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
            <h1 className="keep-line mt-8 text-3xl font-bold text-[#1d1d1f] tracking-tight">{hadLogin ? "로그인" : "시작하기"}</h1>
            <p className="text-lg text-slate-600 leading-snug">카카오로 들어갑니다.</p>
            <p className="text-lg text-slate-600 leading-snug">{hadLogin ? "쓰던 계정으로 이어집니다." : "처음이면 이름만 정하면 됩니다."}</p>
          </div>
          <div className="w-full space-y-1">
            <button
              type="button"
              disabled={kakaoBusy}
              onClick={() => {
                setKakaoError("");
                setKakaoBusy(true);
                try {
                  startKakaoLogin();
                } catch (e: unknown) {
                  setKakaoBusy(false);
                  setKakaoError(e instanceof Error ? e.message : "카카오 로그인을 시작하지 못했습니다.");
                }
              }}
              className="keep-line w-full min-h-12 py-3 rounded-2xl text-lg font-semibold bg-[#FEE500] text-[#191919] hover:bg-[#f5dc00] transition-colors btn-tap disabled:opacity-60"
            >
              {kakaoBusy ? "카카오로 이동 중..." : "카카오로 시작"}
            </button>
            {kakaoError && (
              <p className="text-base text-amber-600" role="alert">
                {kakaoError}
              </p>
            )}

            <p className="text-center pt-1">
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
            <p className="text-lg text-slate-600 leading-snug">사진은 나중에 바꿔도 됩니다.</p>
          </div>
          <div className="w-full space-y-1">
            <ProfileDecorateForm
              info={myInfo}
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
              로그아웃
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
      {shareFallback && (
        <div role="dialog" aria-modal="true" aria-label="링크 직접 복사" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-4 space-y-3">
            <p>링크를 길게 눌러 복사한 뒤 카톡에 붙여 넣으세요.</p>
            <input readOnly aria-label="경기 공유 링크" className="w-full border rounded-lg p-2" value={shareFallback}
              onFocus={e => e.target.select()} onClick={e => e.currentTarget.select()} />
            <button className="w-full rounded-xl bg-slate-100 py-3" onClick={() => setShareFallback("")}>닫기</button>
          </div>
        </div>
      )}
      {!isOnline && (
        <div className="bg-amber-500 text-white text-center text-base py-0.5 px-3" role="alert">
          오프라인입니다. 변경 내용은 연결 후 동기화됩니다.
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
          {authUid && loadGameList().some(hasPending) && (
            <span role="status" className="shrink-0 rounded-lg bg-amber-50 px-1.5 py-1 text-xs text-amber-900">동기화 대기 중</span>
          )}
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
              경기와 시작 방법을 고른 뒤 사람을 모으세요. 4명이 되면 대진을 만듭니다. 만든이와 카카오 계정이 연결된 참가자가 점수를 기록할 수 있습니다.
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
              점수를 기록하기 전에 링크를 열면 명단에 들어갑니다. 신청 경기에서는 빈 자리를 누르세요. 점수 기록이 시작되면 새로 링크를 여는 사람은 결과만 볼 수 있습니다.
            </p>
            <p className="mt-0.5 text-base text-slate-500 leading-tight">
              와이파이 표식은 카카오로 연동된 사람입니다. 남은 경기가 0이면 순위가 확정되고, 성적 화면을 찍어 보내면 됩니다. 만든이가 경기를 삭제하면 다른 사람 목록에서도 사라집니다. 참여자가 빼기를 누르면 그 경기에서 나갑니다.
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
              if (withdrawStep === "verifying") return;
              setShowWithdrawConfirm(false);
              setWithdrawStep("ask");
              setWithdrawError("");
            }}
          />
          <div
            className="fixed left-1/2 top-1/2 z-40 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white p-2 shadow-[0_12px_32px_rgba(47,91,160,0.16)] border border-[#e8eef6]"
            onTouchStart={(e) => { overlayTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              if (withdrawStep === "verifying") return;
              const dy = e.changedTouches[0].clientY - overlayTouchStartRef.current.y;
              const dx = e.changedTouches[0].clientX - overlayTouchStartRef.current.x;
              if (dy > 50 && Math.abs(dy) > Math.abs(dx)) {
                setShowWithdrawConfirm(false);
                setWithdrawStep("ask");
                setWithdrawError("");
              }
            }}
          >
            <p className="text-base text-slate-800 font-medium">계정을 탈퇴할까요?</p>
            <p className="mt-0.5 text-base text-slate-500 leading-tight">
              프로필, 경기 목록, 내가 만든 공유 경기가 삭제됩니다. 참여만 한 경기의 원본은 남습니다.
            </p>
            {withdrawStep === "verifying" ? (
              <p className="mt-2 text-center text-base text-slate-500 py-2">탈퇴하는 중...</p>
            ) : (
              <div className="mt-1 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowWithdrawConfirm(false);
                    setWithdrawStep("ask");
                    setWithdrawError("");
                  }}
                  className="flex-1 py-1 rounded-xl text-base font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setWithdrawError("");
                    setWithdrawStep("verifying");
                    try {
                      const result = await deleteCurrentAccount();
                      if (!result.ok) {
                        setWithdrawError(result.message ?? "탈퇴에 실패했습니다.");
                        setWithdrawStep("ask");
                        return;
                      }
                      if (authUid) clearAccountStorage(authUid);
                      selectGameAccount(null);
                      setSelectedGameId(null);
                      const cleared = { ...DEFAULT_MYINFO };
                      setMyInfo(cleared);
                      setHasUploadedProfileAfterLogin(false);
                      setLoginGatePassed(false);
                      setAuthUid(null);
                      setShowWithdrawConfirm(false);
                      setWithdrawStep("ask");
                      setWithdrawError("");
                      setShareToast("계정을 탈퇴했습니다.");
                      setTimeout(() => setShareToast(null), 3000);
                    } catch (e: unknown) {
                      setWithdrawError(e instanceof Error ? e.message : "탈퇴에 실패했습니다.");
                      setWithdrawStep("ask");
                    }
                  }}
                  className="flex-1 py-1 rounded-xl text-base font-medium bg-red-600 text-white hover:bg-red-700 transition-colors"
                >
                  탈퇴
                </button>
              </div>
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
                  openGame(draftId);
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
                      onClick={() => { setListMenuOpenId(null); openGame(id); }}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setListMenuOpenId(null); openGame(id); } }}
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
            animation: "slideInFromLeftOverlay 0.3s cubic-bezier(0.32, 0.72, 0, 1) forwards",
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
              onClick={() => {
                if (effectiveGameId && hasPending(effectiveGameId)) toast("기기에 저장했습니다. 연결되면 다시 동기화합니다.");
                setSelectedGameId(null);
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
              <p className="text-base text-slate-700">{members.length}명 · 한 경기 {scoreLimit}점 · 끝</p>
            </div>
            ) : (
            <div className="px-4 py-3 space-y-3">
              <p className="text-base text-slate-600">
                {gameMode.label} · 만든이 {loadGame(effectiveGameId ?? "").createdByName || myInfo.name || "-"}
              </p>
              <p className="text-lg font-medium text-slate-800">
                {members.length < gameMode.minPlayers
                  ? `${members.length}명입니다. ${gameMode.minPlayers}명이 되면 대진을 만듭니다.`
                  : members.length > gameMode.maxPlayers
                    ? `${members.length}명입니다. 최대 ${gameMode.maxPlayers}명까지입니다.`
                    : matches.length && hasSavedScore ? `${members.length}명 · 총 ${matches.length}경기 · 남은 경기 ${remainingGames}`
                    : `${members.length}명 · 모두 ${getTargetTotalGames(members.length)}경기 · 한 사람 ${getTargetTotalGames(members.length) > 0 ? Math.round((getTargetTotalGames(members.length) * 4) / members.length) : "-"}경기`}
              </p>
              <label className="block space-y-1">
                <span className="text-lg font-medium text-slate-700">경기 이름</span>
                <input
                  id="game-name"
                  type="text"
                  value={gameName}
                  onChange={e => effectiveGameId && editGame(effectiveGameId, { kind: "settings", name: e.target.value })}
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
                    onChange={e => changeSettings({ date: e.target.value })}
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
                    onChange={e => changeSettings({ time: e.target.value })}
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
                  onChange={e => changeSettings({ location: e.target.value })}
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
                    key={`${effectiveGameId}-${scoreLimit}-${hasSavedScore}`}
                    defaultValue={scoreLimit}
                    inputMode="numeric"
                    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
                    onBlur={e => {
                      const field = e.currentTarget;
                      const next = field.valueAsNumber;
                      field.value = String(scoreLimit);
                      if (!isValidScoreLimit(next)) return toast("한 경기 점수는 1~99 사이의 정수로 입력하세요.");
                      if (next !== scoreLimit) changeSettings({ scoreLimit: next });
                    }}
                    disabled={!isGameSummaryEditable || hasSavedScore}
                    className="w-28 min-h-12 px-3 py-2 rounded-2xl border border-[#d2d2d7] bg-[#fbfbfd] text-[#1d1d1f] text-lg focus:outline-none focus:ring-2 focus:ring-[#0071e3]/25 focus:border-[#0071e3] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:opacity-70 disabled:cursor-not-allowed"
                    aria-label="한 경기당 득점 제한 (직접 입력)"
                  />
                  <span className="text-lg text-slate-600">점</span>
                </div>
                <span className="block text-sm text-slate-600">
                  {hasSavedScore ? "첫 점수를 저장해 모든 경기의 승리 점수가 고정됐습니다." : "모든 경기에 적용되며 첫 점수 저장 후에는 바꿀 수 없습니다."}
                </span>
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
                  {hasSavedScore && !canManageGame ? "점수 기록이 시작되어 보기만 가능합니다."
                    : !isOnRoster && sameName && canJoin ? "아래에서 본인 이름을 확인하고 연결하세요."
                    : gameStartMethod === "signup" && !hasSavedScore ? (signupOpen ? "빈 자리를 눌러 참가합니다." : "신청이 멈춰 있습니다.")
                    : canManageGame ? "명단이 바뀌면 대진을 다시 만드세요."
                    : "참가 명단을 확인하세요."}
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
            {gameStartMethod === "signup" && !hasSavedScore && members.length < signupSlots && (
              <div className="px-2 py-1 space-y-1">
                {Array.from({ length: signupSlots - members.length }, (_, i) => members.length + i + 1).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    disabled={!signupOpen}
                    onClick={() => {
                      if (!isOnRoster && signupOpen) {
                        addMemberAsMe();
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
            {isGameOwner && gameStartMethod === "signup" && effectiveGameId && !hasSavedScore && (
              <div className="border-t border-[#e8eef6] px-2 py-1 flex gap-2">
                <button
                  type="button"
                  onClick={() => editGame(effectiveGameId, { kind: "settings", slots: Math.min(gameMode.maxPlayers, signupSlots + 1) })}
                  className="flex-1 min-h-12 py-2 rounded-2xl text-base bg-slate-100 text-slate-700 btn-tap"
                >
                  자리 늘리기
                </button>
                <button
                  type="button"
                  onClick={() => editGame(effectiveGameId, { kind: "settings", slots: Math.max(members.length, gameMode.minPlayers, signupSlots - 1) })}
                  className="flex-1 min-h-12 py-2 rounded-2xl text-base bg-slate-100 text-slate-700 btn-tap"
                >
                  자리 줄이기
                </button>
                <button
                  type="button"
                  onClick={() => editGame(effectiveGameId, { kind: "settings", open: !signupOpen })}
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
                    if (addMember(trimmed, newMemberGender)) setNewMemberName("");
                  }}
                  className="w-full min-h-12 rounded-2xl text-lg font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] transition-colors btn-tap"
                >
                  이 사람 넣기
                </button>
              </div>
            </div>
            )}
            <div className="border-t border-[#e8eef6] px-2 py-1 space-y-1">
              {canJoin && (
              <button
                type="button"
                onClick={addMemberAsMe}
                className="w-full min-h-12 py-3 rounded-2xl text-lg font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors btn-tap"
              >
                {sameName ? `${sameName.name} 이름에 내 계정 연결` : "내가 참가"}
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
                <p className="text-base text-slate-700 text-center">{members.length}명이 모였습니다. 대진 만들기를 누르세요.</p>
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

          {detailStep === "score" && matches.length === 0 && (
            <p className="text-lg text-slate-600 text-center px-2 py-3 leading-snug">아직 대진이 없습니다. 사람에서 사람을 모은 뒤 대진 만들기를 누르세요.</p>
          )}
          {(detailStep === "draw" || detailStep === "score") && matches.length > 0 && (
          <>
          {detailStep === "score" && rosterOutOfSync && (
            <p className="text-base text-amber-800 text-center px-2 py-0.5">{rosterNeedsRedrawMessage(members.length, gameMode.minPlayers, gameMode.maxPlayers, remainingGames)}</p>
          )}
          {detailStep === "score" && canManageGame && !isOnRoster && (
            <p className="px-2 text-sm text-center text-slate-600">만든이로 점수를 기록합니다. 개인 전적에는 포함되지 않습니다.</p>
          )}
          {detailStep === "score" && !canManageGame && (
            <p className="text-base text-slate-600 text-center px-2 py-0.5">만든이와 계정이 연결된 참가자가 점수를 적습니다.</p>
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
                        {members.length}명 · {matches.length}경기 · {scoreLimit}점 선취{memberCount !== members.length ? " · 교체 전 기록 포함" : ""}
                      </p>
                      <p className="text-base text-slate-700 leading-snug">
                        끝 {completedCount} · 치는 중 {ongoingCount} · 남음 {waitingCount}
                      </p>
                      <p className="mt-1 text-sm text-slate-600">
                        듀스 없이 이긴 팀은 {scoreLimit}점, 진 팀은 {scoreLimit === 1 ? "0" : `0~${scoreLimit - 1}`}점입니다.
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
                        setScoreInputs(prev => ({ ...prev, [m.id]: scoreDraft(m) }));
                        setEditingScoreMatchId(m.id);
                      }}
                      onCancelEdit={() => clearScoreDraft(m.id)}
                      onChangeScore={(side, value) => updateScoreInput(m, side, value)}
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
              <p className="text-base text-slate-600 mt-1">승수가 같으면 누적 득실차가 큰 사람이 앞섭니다.</p>
              {hasLegacyScores && (
                <p className="mt-1 text-sm text-amber-800">승리 점수가 {scoreLimit}점과 다른 기존 기록이 있습니다. 점수 탭에서 확인하세요.</p>
              )}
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
            {/* 로그인 상태: 카카오 + 로그아웃 */}
            {loginGatePassed && (
              <div className="rounded-2xl bg-white border border-[#d7e0ec] overflow-hidden card-app">
                <div className="px-3 py-3 flex items-center gap-3">
                  <ProfileAvatar url={myInfo.profileImageUrl} name={myInfo.name} gender={myInfo.gender} size={80} linked />
                  <div className="min-w-0 flex-1">
                    <p className="text-base text-slate-600">카카오 로그인</p>
                    <p className="text-lg font-semibold text-slate-900 truncate">{myInfo.name || "이름 없음"}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setProfileDraft({ ...myInfo }); setProfileEditOpen(true); }}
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
                <li>카카오로 들어오고, 이름만 정하면 됩니다.</li>
                <li>나에서 친구를 모아 두면, 경기에서 바로 넣습니다.</li>
                <li>경기 만들기에서 경기를 고르고, 사람 모으는 방법을 고릅니다.</li>
                <li>사람에서 친구를 모으고, 4명이 되면 대진을 만듭니다.</li>
                <li>와이파이 표식은 카카오로 연동된 사람입니다. 만든이와 연동된 참가자가 점수를 적습니다.</li>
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
                      setWithdrawError("");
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
          role="dialog" aria-modal="true"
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
              info={profileDraft}
              onChange={setProfileDraft}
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
              disabled={!isOnline || creating}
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
              disabled={!isOnline || creating}
              onClick={() => addGameToRecord(startMethodModeId, "court")}
              className="w-full py-2 rounded-2xl text-left px-3 bg-[#f7faff] border border-[#e8eef6] btn-tap"
            >
              <p className="text-base font-semibold text-slate-800">코트에서 바로 시작</p>
              <p className="text-base text-slate-500">경기를 열고, 나와 친구를 넣은 뒤 대진을 만듭니다.</p>
            </button>
            <button
              type="button"
              disabled={!isOnline || creating}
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
              disabled={!isOnline || creating}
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
  const params = useParams<{ id?: string }>();
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-slate-500 text-base">로딩 중...</div>}>
      <GameView gameId={params?.id ?? null} />
    </Suspense>
  );
}
