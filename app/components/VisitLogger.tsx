"use client";

import { useEffect } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { ensureFirebase, getAuthInstance } from "@/lib/firebase";
import { recordAppUsage, recordAppVisit } from "@/lib/visit-log";

export function VisitLogger() {
  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;
    recordAppVisit().catch(() => {});
    ensureFirebase().then(() => {
      if (cancelled) return;
      const auth = getAuthInstance();
      if (!auth) return;
      unsub = onAuthStateChanged(auth, (user) => {
        if (user?.phoneNumber) recordAppUsage(user.uid).catch(() => {});
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);
  return null;
}
