const FALLBACK_ADMIN_UID = "oPS1nFsbqSWsYmHywBsrqqnofia2";

export function getAdminUid(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_ADMIN_UID ?? "").trim();
  return fromEnv || FALLBACK_ADMIN_UID;
}

export function isAdminUid(uid: string | null | undefined): boolean {
  const adminUid = getAdminUid();
  return Boolean(adminUid && uid && uid === adminUid);
}
