import { createSign } from "crypto";

function base64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function readPrivateKey(): string {
  const raw = (process.env.FIREBASE_PRIVATE_KEY ?? "").trim();
  if (!raw) return "";
  return raw.replace(/\\n/g, "\n");
}

export function isFirebaseAdminReady(): boolean {
  return Boolean((process.env.FIREBASE_CLIENT_EMAIL ?? "").trim() && readPrivateKey());
}

/** Firebase Auth custom token. 서비스 계정으로만 서명한다. */
export function createFirebaseCustomToken(uid: string): string {
  const email = (process.env.FIREBASE_CLIENT_EMAIL ?? "").trim();
  const privateKey = readPrivateKey();
  if (!email || !privateKey) {
    throw new Error("Firebase 관리자 키가 없습니다.");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: email,
      sub: email,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
      iat: now,
      exp: now + 3600,
      uid,
    })
  );
  const unsigned = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const signature = base64url(signer.sign(privateKey));
  return `${unsigned}.${signature}`;
}
