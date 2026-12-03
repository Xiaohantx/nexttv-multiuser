"use client";

import { create } from "zustand";

export const useAuthStore = create((set) => ({
  user: null,
  siteConfig: null,
  hydrated: false,
  lastSyncedUserId: null,

  setBootstrapData: ({ user, siteConfig }) =>
    set({
      user: user || null,
      siteConfig: siteConfig || null,
      hydrated: true,
      lastSyncedUserId: user?.id ?? null,
    }),

  setSiteConfig: (siteConfig) =>
    set({
      siteConfig: siteConfig || null,
    }),

  setUser: (user) =>
    set({
      user: user || null,
    }),

  clearAuth: () =>
    set({
      user: null,
      siteConfig: null,
      hydrated: false,
      lastSyncedUserId: null,
    }),
}));
