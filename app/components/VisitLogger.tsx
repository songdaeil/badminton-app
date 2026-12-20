"use client";

import { useEffect } from "react";
import { ensureFirebase, getAuthInstance } from "@/lib/firebase";
import { isAdminUid } from "@/lib/admin";
import { recordAppUsage, recordAppVisit } from "@/lib/visit-log";

export function VisitLogger() {
  useEffect(() => {
    let cancelled = false;
    ensureFirebase().then(async () => {
      if (cancelled) return;
      const auth = getAuthInstance();
      if (auth) await auth.authStateReady();
      if (cancelled) return;
      const user = auth?.currentUser;
      const uid = user?.phoneNumber ? user.uid : null;
      if (isAdminUid(uid)) return;
      recordAppVisit().catch(() => {});
      if (uid) recordAppUsage(uid).catch(() => {});
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
