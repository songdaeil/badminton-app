"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";

const SESSION_SKIP_KEY = "badminton_pwa_prompt_skipped";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as { standalone?: boolean };
  if (nav.standalone === true) return true;
  return window.matchMedia("(display-mode: standalone)").matches;
}

function isIos(): boolean {
  if (typeof window === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isAndroid(): boolean {
  if (typeof window === "undefined") return false;
  return /Android/i.test(navigator.userAgent);
}

function isInAppBrowser(): boolean {
  if (typeof window === "undefined") return false;
  return /KAKAOTALK|Instagram|FBAN|FBAV|Line\/|NAVER|DaumApps|everytimeApp|; wv\)/i.test(navigator.userAgent);
}

function isKakao(): boolean {
  if (typeof window === "undefined") return false;
  return /KAKAOTALK/i.test(navigator.userAgent);
}

function isIosSafari(): boolean {
  if (!isIos() || isInAppBrowser()) return false;
  return /Safari/i.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(navigator.userAgent);
}

export function PwaInstallPrompt() {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<InstallPromptEvent | null>(null);
  const [copied, setCopied] = useState(false);
  const [pageUrl, setPageUrl] = useState("");
  const [inApp, setInApp] = useState(false);
  const [kakao, setKakao] = useState(false);
  const [ios, setIos] = useState(false);
  const [iosSafari, setIosSafari] = useState(false);
  const [android, setAndroid] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if ((pathname ?? "").startsWith("/admin") || (pathname ?? "").includes("/kakao/callback")) {
      return;
    }
    if (isStandalone()) return;
    try {
      if (sessionStorage.getItem(SESSION_SKIP_KEY) === "1") return;
    } catch {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      setInApp(isInAppBrowser());
      setKakao(isKakao());
      setPageUrl(window.location.href);
      setIos(isIos());
      setIosSafari(isIosSafari());
      setAndroid(isAndroid());
      setReady(true);
      setOpen(true);
    });

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setOpen(false);
      setDeferredPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [pathname]);

  const skip = useCallback(() => {
    setOpen(false);
    try {
      sessionStorage.setItem(SESSION_SKIP_KEY, "1");
    } catch {}
  }, []);

  const install = useCallback(async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === "accepted") setOpen(false);
    } catch {
      setDeferredPrompt(null);
    }
  }, [deferredPrompt]);

  const copyLink = useCallback(async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      return;
    } catch {}
    try {
      const area = document.createElement("textarea");
      area.value = url;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(area);
      setCopied(copied);
    } catch {
      setCopied(false);
    }
  }, []);

  const openChrome = useCallback(() => {
    const { host, pathname, search } = window.location;
    window.location.href = `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`;
  }, []);

  if ((pathname ?? "").startsWith("/admin") || (pathname ?? "").includes("/kakao/callback") || !ready || !open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[#f3f6fb] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:items-center" role="dialog" aria-modal="true" aria-labelledby="pwa-install-title">
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <Image unoptimized src="/icon-192.png" alt="" width={96} height={96} className="block h-24 w-24 rounded-[1.6rem] object-contain shadow-[0_8px_24px_rgba(47,91,160,0.16)]" />
        <h1 id="pwa-install-title" className="keep-line mt-5 text-3xl font-bold tracking-tight text-[#1d1d1f]">홈 화면에 넣기</h1>
        <p className="mt-2 text-lg leading-snug text-slate-600">다음에 아이콘만 누르면 바로 들어갑니다.</p>

        {inApp ? (
          <div className="mt-6 w-full space-y-3 text-left">
            <p className="text-lg leading-snug text-[#1d1d1f]">
              {kakao
                ? ios
                  ? "카톡 안에서는 홈 화면에 넣을 수 없습니다. 오른쪽 위 ··· 을 누르고 Safari로 열기를 고르세요."
                  : "카톡 안에서는 홈 화면에 넣을 수 없습니다. Chrome으로 연 뒤 다시 추가하세요."
                : "앱 안에서는 홈 화면에 넣을 수 없습니다. Chrome 또는 Safari로 열어 주세요."}
            </p>
            {android ? (
              <button
                type="button"
                onClick={openChrome}
                className="keep-line w-full min-h-12 rounded-2xl bg-[#0071e3] py-3 text-lg font-semibold text-white"
              >
                Chrome으로 열기
              </button>
            ) : null}
            <button
              type="button"
              onClick={copyLink}
              className="keep-line w-full min-h-12 rounded-2xl border-2 border-[#0071e3] bg-white py-3 text-lg font-semibold text-[#0071e3]"
            >
              {copied ? "링크를 복사했습니다" : "링크 복사"}
            </button>
            {pageUrl ? <p className="break-all text-base leading-snug text-slate-500">{pageUrl}</p> : null}
          </div>
        ) : iosSafari ? (
          <ol className="mt-6 w-full list-decimal space-y-2 pl-6 text-left text-lg leading-snug text-[#1d1d1f]">
            <li>아래 공유 버튼(□↑)을 누르세요.</li>
            <li>홈 화면에 추가를 누르세요.</li>
            <li>추가를 누르면 아이콘이 생깁니다.</li>
          </ol>
        ) : ios ? (
          <p className="mt-6 text-lg leading-snug text-[#1d1d1f]">
            아이폰은 Safari에서 열어야 홈 화면에 넣을 수 있습니다. 공유 버튼에서 홈 화면에 추가를 누르세요.
          </p>
        ) : deferredPrompt ? (
          <button
            type="button"
            onClick={install}
            className="keep-line mt-6 w-full min-h-12 rounded-2xl bg-[#0071e3] py-3 text-lg font-semibold text-white"
          >
            홈 화면에 추가
          </button>
        ) : (
          <p className="mt-6 text-lg leading-snug text-[#1d1d1f]">
            {android
              ? "Chrome 메뉴(⋮)에서 앱 설치 또는 홈 화면에 추가를 누르세요."
              : "브라우저 메뉴에서 앱 설치 또는 홈 화면에 추가를 누르세요."}
          </p>
        )}

        <button
          type="button"
          onClick={skip}
          className="keep-line mt-4 min-h-12 w-full rounded-2xl py-3 text-lg font-medium text-slate-600"
        >
          나중에
        </button>
      </div>
    </div>
  );
}
