"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { finishKakaoLogin } from "@/lib/kakao-auth";

function KakaoCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const state = searchParams.get("state");
  const [failure, setFailure] = useState("");
  const attempt = useRef<{ key: string; promise: Promise<void> } | null>(null);
  const message = error ? (error === "access_denied" ? "카카오 로그인을 취소했습니다." : "카카오 로그인에 실패했습니다.")
    : !code ? "카카오 인증 코드가 없습니다." : failure || "카카오 로그인 중...";

  useEffect(() => {
    if (error || !code) return;
    let cancelled = false;
    const key = JSON.stringify([code, state]);
    if (attempt.current?.key !== key) {
      attempt.current = { key, promise: finishKakaoLogin(code, state, window.location.pathname) };
    }
    attempt.current.promise
      .then(() => {
        if (!cancelled) router.replace("/");
      })
      .catch((e: unknown) => {
        if (!cancelled) setFailure(e instanceof Error ? e.message : "카카오 로그인에 실패했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, [router, code, state, error]);

  return (
    <div className="min-h-dvh bg-[#f3f6fb] text-[#1d1d1f] flex flex-col items-center justify-center px-4">
      <p className="text-lg font-medium text-center">{message}</p>
      {message !== "카카오 로그인 중..." ? (
        <button type="button" onClick={() => router.replace("/")} className="mt-4 text-lg font-medium text-[#0071e3]">
          돌아가기
        </button>
      ) : null}
    </div>
  );
}

export default function KakaoCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[#f3f6fb] text-[#1d1d1f] flex items-center justify-center">
          <p className="text-lg font-medium">카카오 로그인 중...</p>
        </div>
      }
    >
      <KakaoCallbackInner />
    </Suspense>
  );
}
