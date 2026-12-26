"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { finishKakaoLogin } from "@/lib/kakao-auth";

function KakaoCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [message, setMessage] = useState("카카오 로그인 중...");

  useEffect(() => {
    const error = searchParams.get("error");
    const code = searchParams.get("code");
    const state = searchParams.get("state");
    if (error) {
      setMessage(error === "access_denied" ? "카카오 로그인을 취소했습니다." : "카카오 로그인에 실패했습니다.");
      return;
    }
    if (!code) {
      setMessage("카카오 인증 코드가 없습니다.");
      return;
    }
    let cancelled = false;
    finishKakaoLogin(code, state, window.location.pathname)
      .then(() => {
        if (!cancelled) router.replace("/");
      })
      .catch((e: unknown) => {
        if (!cancelled) setMessage(e instanceof Error ? e.message : "카카오 로그인에 실패했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  return (
    <div className="min-h-dvh bg-[#f3f6fb] text-[#1d1d1f] flex flex-col items-center justify-center px-4">
      <p className="text-lg font-medium text-center">{message}</p>
      {message !== "카카오 로그인 중..." ? (
        <a href="/" className="mt-4 text-lg font-medium text-[#0071e3]">
          돌아가기
        </a>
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
