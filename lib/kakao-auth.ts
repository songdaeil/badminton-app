"use client";

import { signInWithCustomToken, signOut as firebaseSignOut } from "firebase/auth";
import { ensureFirebase, getAuthInstance } from "@/lib/firebase";

export const KAKAO_STATE_KEY = "badminton_kakao_oauth_state";
export const KAKAO_NICKNAME_KEY = "badminton_kakao_nickname";
export const KAKAO_PHOTO_KEY = "badminton_kakao_photo";

const ALLOWED_CALLBACK_PATHS = ["/kakao/callback", "/auth/kakao/callback"] as const;

export function getKakaoClientId(): string {
  return (
    (process.env.NEXT_PUBLIC_KAKAO_REST_API_KEY ?? "").trim() ||
    (process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY ?? "").trim()
  );
}

export function getKakaoRedirectUri(pathname?: string): string {
  const path = ALLOWED_CALLBACK_PATHS.includes((pathname ?? "") as (typeof ALLOWED_CALLBACK_PATHS)[number])
    ? pathname
    : "/kakao/callback";
  return `${window.location.origin}${path}`;
}

export function resolveKakaoRedirectUri(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_KAKAO_REDIRECT_URI ?? "").trim();
  if (fromEnv) {
    try {
      const parsed = new URL(fromEnv);
      if (parsed.origin === window.location.origin) return fromEnv;
    } catch {
      /* 현재 주소 기준으로 다시 만든다 */
    }
  }
  return `${window.location.origin}/kakao/callback`;
}

export function startKakaoLogin(): void {
  const clientId = getKakaoClientId();
  if (!clientId) throw new Error("카카오 로그인 설정이 없습니다.");
  const state = crypto.randomUUID();
  sessionStorage.setItem(KAKAO_STATE_KEY, state);
  const redirectUri = resolveKakaoRedirectUri();
  const url = new URL("https://kauth.kakao.com/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  window.location.assign(url.toString());
}

export async function finishKakaoLogin(code: string, state: string | null, pathname: string): Promise<void> {
  const expected = sessionStorage.getItem(KAKAO_STATE_KEY);
  sessionStorage.removeItem(KAKAO_STATE_KEY);
  if (!expected || !state || expected !== state) {
    throw new Error("카카오 로그인을 다시 시도해 주세요.");
  }
  const redirectUri = getKakaoRedirectUri(pathname);
  const response = await fetch("/api/kakao-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, redirectUri }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    token?: string;
    nickname?: string;
    profileImageUrl?: string;
    message?: string;
  };
  if (!response.ok || !data.token) {
    throw new Error(data.message || "카카오 로그인에 실패했습니다.");
  }
  if (data.nickname) sessionStorage.setItem(KAKAO_NICKNAME_KEY, data.nickname);
  else sessionStorage.removeItem(KAKAO_NICKNAME_KEY);
  if (data.profileImageUrl) sessionStorage.setItem(KAKAO_PHOTO_KEY, data.profileImageUrl);
  else sessionStorage.removeItem(KAKAO_PHOTO_KEY);

  const ok = await ensureFirebase();
  const auth = getAuthInstance();
  if (!ok || !auth) throw new Error("로그인 준비가 되지 않았습니다.");
  await signInWithCustomToken(auth, data.token);
}

export async function signOutKakao(): Promise<void> {
  const auth = getAuthInstance();
  if (auth) await firebaseSignOut(auth);
}
