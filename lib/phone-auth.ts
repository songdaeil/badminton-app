"use client";

/**
 * Firebase 전화번호 로그인
 * - Firebase 콘솔에서 Authentication → Sign-in method → 전화번호 사용 설정 필요
 * - 로컬 개발: localhost는 전화 인증 허용 도메인이 아니므로, 콘솔에서 테스트 전화번호 추가 후 사용 권장
 */

import {
  ConfirmationResult,
  RecaptchaVerifier,
  reauthenticateWithPhoneNumber,
  signInWithPhoneNumber,
  signOut as firebaseSignOut,
} from "firebase/auth";
import { getAuthInstance } from "@/lib/firebase";

/** 한국 번호 010-1234-5678 형태를 E.164 (+821012345678)로 변환 */
export function normalizePhoneNumber(input: string): string {
  const digits = input.replace(/\D/g, "");
  if (digits.length >= 9 && digits.startsWith("010")) {
    return "+82" + digits.slice(1);
  }
  if (digits.length >= 10 && digits.startsWith("82")) {
    return "+" + digits;
  }
  if (digits.length >= 9) {
    return "+82" + digits;
  }
  return "+82" + digits;
}

/** reCAPTCHA용 컨테이너 id (페이지에 숨김 div가 있으면 사용, 없으면 동적 생성) */
export const PHONE_RECAPTCHA_CONTAINER_ID = "phone-recaptcha-container";

let recaptchaVerifier: RecaptchaVerifier | null = null;

type RecaptchaWidget = { reset: (widgetId?: number) => void };

/** reCAPTCHA 위젯이 닫힌 뒤 내부 정리가 끝나기 전에 reset/제거하면 element.style 접근에서 null 오류가 난다. */
function resetRecaptchaWidget(verifier: RecaptchaVerifier | null): void {
  if (!verifier) return;
  try {
    const recaptcha = (verifier as unknown as { recaptcha?: RecaptchaWidget | null }).recaptcha;
    recaptcha?.reset();
  } catch {
    // ignore
  }
}

/**
 * 매번 새 컨테이너에 reCAPTCHA를 그려 "already been rendered in this element" 방지.
 * 이전 컨테이너는 DOM에 남겨 둔다. reCAPTCHA가 닫힌 뒤에도 해당 노드의 style을 읽기 때문이다.
 */
function createFreshRecaptchaVerifier(): RecaptchaVerifier {
  const auth = getAuthInstance();
  if (!auth) throw new Error("Firebase Auth가 초기화되지 않았습니다.");
  if (recaptchaVerifier) {
    try {
      recaptchaVerifier.clear();
    } catch {
      // ignore
    }
    recaptchaVerifier = null;
  }
  if (typeof document === "undefined" || !document.body) {
    throw new Error("전화 인증은 브라우저 환경에서만 사용할 수 있습니다.");
  }
  const containerId = `phone-recaptcha-${Date.now()}`;
  const el = document.createElement("div");
  el.id = containerId;
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = "position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;";
  document.body.appendChild(el);
  recaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
    size: "invisible",
    callback: () => {
      resetRecaptchaWidget(recaptchaVerifier);
    },
    "expired-callback": () => {
      resetRecaptchaWidget(recaptchaVerifier);
    },
    "error-callback": () => {
      resetRecaptchaWidget(recaptchaVerifier);
    },
  });
  return recaptchaVerifier;
}

/**
 * 전화번호로 인증문자 요청. 성공 시 인증번호 입력 후 confirmPhoneCode 호출.
 */
export async function startPhoneAuth(phoneNumber: string): Promise<ConfirmationResult> {
  const auth = getAuthInstance();
  if (!auth) throw new Error("Firebase Auth가 초기화되지 않았습니다.");
  const normalized = normalizePhoneNumber(phoneNumber);
  const verifier = createFreshRecaptchaVerifier();
  const confirmationResult = await signInWithPhoneNumber(auth, normalized, verifier);
  return confirmationResult;
}

/**
 * 수신한 인증번호로 로그인 완료.
 */
export async function confirmPhoneCode(confirmationResult: ConfirmationResult, code: string): Promise<{ phoneNumber: string }> {
  const result = await confirmationResult.confirm(code);
  const phoneNumber = result.user.phoneNumber ?? "";
  return { phoneNumber };
}

/** 로그인한 전화번호로 인증문자를 다시 보낸다. 탈퇴 전 본인 확인용. */
export async function startPhoneReauth(): Promise<ConfirmationResult> {
  const auth = getAuthInstance();
  const user = auth?.currentUser;
  if (!auth || !user?.phoneNumber) throw new Error("로그인이 필요합니다.");
  const verifier = createFreshRecaptchaVerifier();
  return reauthenticateWithPhoneNumber(user, user.phoneNumber, verifier);
}

/** 탈퇴 전 인증번호가 맞는지 확인한다. 계정이 바뀌면 실패로 본다. */
export async function confirmPhoneReauth(confirmationResult: ConfirmationResult, code: string): Promise<void> {
  const auth = getAuthInstance();
  const beforeUid = auth?.currentUser?.uid;
  if (!beforeUid) throw new Error("로그인이 필요합니다.");
  const result = await confirmationResult.confirm(code);
  if (result.user.uid !== beforeUid) throw new Error("로그인한 전화번호와 인증이 다릅니다.");
}

/**
 * 현재 로그인된 Firebase Auth 사용자(전화번호) 반환. 없으면 null.
 */
export function getCurrentPhoneUser(): { phoneNumber: string } | null {
  const auth = getAuthInstance();
  if (!auth?.currentUser?.phoneNumber) return null;
  return { phoneNumber: auth.currentUser.phoneNumber };
}

/**
 * 전화번호 로그아웃
 */
export async function signOutPhone(): Promise<void> {
  const auth = getAuthInstance();
  if (auth) await firebaseSignOut(auth);
  if (recaptchaVerifier) {
    try {
      recaptchaVerifier.clear();
    } catch {
      // ignore
    }
  }
  recaptchaVerifier = null;
}

export function isPhoneAuthAvailable(): boolean {
  return getAuthInstance() != null;
}
