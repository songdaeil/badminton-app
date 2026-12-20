export function getAdminUid(): string {
  return (process.env.NEXT_PUBLIC_ADMIN_UID ?? "").trim();
}

export function isAdminUid(uid: string | null | undefined): boolean {
  const adminUid = getAdminUid();
  return Boolean(adminUid && uid && uid === adminUid);
}
