import { NextResponse } from "next/server";
import { createFirebaseCustomToken, isFirebaseAdminReady } from "@/lib/firebase-admin";

const ALLOWED_REDIRECTS = new Set([
  "http://127.0.0.1:3000/kakao/callback",
  "http://localhost:3000/kakao/callback",
  "https://badminton-app-beta.vercel.app/kakao/callback",
  "http://127.0.0.1:3000/auth/kakao/callback",
  "http://localhost:3000/auth/kakao/callback",
  "https://badminton-app-beta.vercel.app/auth/kakao/callback",
]);

type KakaoTokenResponse = {
  access_token?: string;
  error?: string;
  error_code?: string;
  error_description?: string;
};

function kakaoTokenErrorMessage(tokenJson: KakaoTokenResponse): string {
  const code = (tokenJson.error_code ?? "").trim();
  const description = (tokenJson.error_description ?? "").trim();
  if (code === "KOE130" || /suspended/i.test(description)) {
    return "카카오 앱이 중지되어 있습니다. 카카오 개발자 콘솔에서 앱을 다시 켜 주세요.";
  }
  if (code === "KOE125") {
    return "카카오 앱 또는 개발자 계정이 중지되어 있습니다.";
  }
  if (code === "KOE010" || /bad client credentials/i.test(description)) {
    return "카카오 로그인 설정이 올바르지 않습니다.";
  }
  if (code === "KOE303" || /redirect uri mismatch/i.test(description)) {
    return "카카오 로그인 주소가 올바르지 않습니다.";
  }
  if (code === "KOE320" || /authorization code not found/i.test(description)) {
    return "카카오 로그인을 다시 시도해 주세요.";
  }
  return "카카오 토큰을 받지 못했습니다.";
}

type KakaoMeResponse = {
  id?: number;
  kakao_account?: {
    profile?: {
      nickname?: string;
      profile_image_url?: string;
    };
  };
  properties?: {
    nickname?: string;
    profile_image?: string;
  };
};

function kakaoRestKey(): string {
  return (process.env.KAKAO_REST_API_KEY ?? process.env.NEXT_PUBLIC_KAKAO_REST_API_KEY ?? "").trim();
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as { code?: unknown; redirectUri?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    const redirectUri = typeof body?.redirectUri === "string" ? body.redirectUri.trim() : "";
    if (!code) {
      return NextResponse.json({ message: "카카오 인증 코드가 없습니다." }, { status: 400 });
    }
    if (!ALLOWED_REDIRECTS.has(redirectUri)) {
      return NextResponse.json({ message: "카카오 로그인 주소가 올바르지 않습니다." }, { status: 400 });
    }

    const clientId = kakaoRestKey();
    const clientSecret = (process.env.KAKAO_CLIENT_SECRET ?? "").trim();
    if (!clientId) {
      return NextResponse.json({ message: "카카오 로그인 설정이 없습니다." }, { status: 500 });
    }
    if (!isFirebaseAdminReady()) {
      return NextResponse.json({ message: "Firebase 관리자 키가 없습니다." }, { status: 500 });
    }

    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code,
    });
    if (clientSecret) tokenBody.set("client_secret", clientSecret);

    const tokenRes = await fetch("https://kauth.kakao.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: tokenBody,
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as KakaoTokenResponse;
    if (!tokenRes.ok || !tokenJson.access_token) {
      return NextResponse.json(
        { message: kakaoTokenErrorMessage(tokenJson) },
        { status: 401 }
      );
    }

    const meRes = await fetch("https://kapi.kakao.com/v2/user/me", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    const me = (await meRes.json().catch(() => ({}))) as KakaoMeResponse;
    if (!meRes.ok || typeof me.id !== "number") {
      return NextResponse.json({ message: "카카오 계정을 확인하지 못했습니다." }, { status: 401 });
    }

    const nickname = (me.kakao_account?.profile?.nickname || me.properties?.nickname || "").trim();
    const profileImageUrl = (me.kakao_account?.profile?.profile_image_url || me.properties?.profile_image || "").trim();
    const uid = `kakao_${me.id}`;
    const token = createFirebaseCustomToken(uid);
    return NextResponse.json({
      token,
      nickname: nickname || undefined,
      profileImageUrl: profileImageUrl || undefined,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "카카오 로그인에 실패했습니다.";
    return NextResponse.json({ message }, { status: 500 });
  }
}
