"use client";

import { useEffect } from "react";
import { useAuthStore } from "@/store/useAuthStore";
import {
  usePlayHistoryStore,
  flushPendingHistorySync,
} from "@/store/usePlayHistoryStore";
import { useFavoritesStore } from "@/store/useFavoritesStore";
import { useSearchHistoryStore } from "@/store/useSearchHistoryStore";
import { useSettingsStore } from "@/store/useSettingsStore";

export function AccountSyncProvider({ children }) {
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        const res = await fetch("/api/bootstrap", { cache: "no-store" });
        if (res.status === 401) {
          useAuthStore.getState().clearAuth();
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled || !data?.user) return;

        useAuthStore.getState().setBootstrapData({
          user: data.user,
          siteConfig: data.siteConfig,
        });

        usePlayHistoryStore.getState().hydrateFromServer(data.playHistory || []);
        useFavoritesStore.getState().hydrateFromServer(data.favorites || []);
        useSearchHistoryStore
          .getState()
          .hydrateFromServer(data.searchHistory || []);
        useSettingsStore
          .getState()
          .applySiteConfig(data.siteConfig, data.preferences);

        if (data.siteConfig?.siteName) {
          document.title = data.siteConfig.siteName;
        }
      } catch {
        // ignore transient network errors during bootstrap
      }
    }

    bootstrap();

    const handlePageHide = () => flushPendingHistorySync();
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handlePageHide);
    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handlePageHide);
    };
  }, []);

  return children;
}
