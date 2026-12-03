"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

const MAX_HISTORY_ITEMS = 20;

export const useSearchHistoryStore = create(
  persist(
    (set, get) => ({
      searchHistory: [],

      hydrateFromServer: (items) =>
        set({ searchHistory: Array.isArray(items) ? items : [] }),

      addToHistory: (searchTerm) => {
        if (!searchTerm || !searchTerm.trim()) return;

        const trimmedTerm = searchTerm.trim();
        const currentHistory = get().searchHistory;

        const newHistory = [
          trimmedTerm,
          ...currentHistory.filter((item) => item !== trimmedTerm),
        ].slice(0, MAX_HISTORY_ITEMS);

        set({ searchHistory: newHistory });

        if (typeof window !== "undefined") {
          fetch("/api/user/search-history", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ keyword: trimmedTerm }),
          }).catch(() => {});
        }
      },

      removeFromHistory: (searchTerm) => {
        const currentHistory = get().searchHistory;
        const newHistory = currentHistory.filter((item) => item !== searchTerm);
        set({ searchHistory: newHistory });

        if (typeof window !== "undefined") {
          const params = new URLSearchParams({ keyword: String(searchTerm) });
          fetch(`/api/user/search-history?${params.toString()}`, {
            method: "DELETE",
          }).catch(() => {});
        }
      },

      clearHistory: () => {
        set({ searchHistory: [] });
        if (typeof window !== "undefined") {
          fetch("/api/user/search-history?all=1", { method: "DELETE" }).catch(
            () => {},
          );
        }
      },
    }),
    {
      name: "nexttv-search-history",
    },
  ),
);
