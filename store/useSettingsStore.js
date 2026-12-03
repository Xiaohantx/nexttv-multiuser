"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEFAULT_VIDEO_SOURCES, DEFAULT_DANMAKU_SOURCES } from "../lib/constants";

function syncUserPreferences(patch) {
  if (typeof window === "undefined") return;
  fetch("/api/user/preferences", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }).catch(() => {});
}

export const useSettingsStore = create(
  persist(
    (set, get) => ({
      videoSources: DEFAULT_VIDEO_SOURCES,
      danmakuSources: DEFAULT_DANMAKU_SOURCES,

      blockAdEnabled: false,
      skipConfig: { enable: false, intro_time: 0, outro_time: 0 },

      doubanProxy: "https://movie.douban.cmliussss.com",
      doubanImageProxy: "img.doubanio.cmliussss.com",

      applySiteConfig: (siteConfig, preferences) =>
        set((state) => {
          const next = {};
          if (preferences) {
            if (typeof preferences.blockAdEnabled === "boolean") {
              next.blockAdEnabled = preferences.blockAdEnabled;
            }
            if (preferences.skipConfig) {
              next.skipConfig = preferences.skipConfig;
            }
          }
          if (siteConfig) {
            if (!siteConfig.allowUserCustomSources) {
              next.videoSources = Array.isArray(siteConfig.videoSources)
                ? siteConfig.videoSources
                : DEFAULT_VIDEO_SOURCES;
              next.danmakuSources = Array.isArray(siteConfig.danmakuSources)
                ? siteConfig.danmakuSources
                : DEFAULT_DANMAKU_SOURCES;
              if (siteConfig.doubanProxy) next.doubanProxy = siteConfig.doubanProxy;
              if (siteConfig.doubanImageProxy) {
                next.doubanImageProxy = siteConfig.doubanImageProxy;
              }
            } else {
              // Keep local overrides if present, else fallback to admin siteConfig
              next.videoSources =
                state.videoSources?.length > 0
                  ? state.videoSources
                  : siteConfig.videoSources || DEFAULT_VIDEO_SOURCES;
              next.danmakuSources =
                state.danmakuSources?.length > 0
                  ? state.danmakuSources
                  : siteConfig.danmakuSources || DEFAULT_DANMAKU_SOURCES;
              next.doubanProxy =
                state.doubanProxy || siteConfig.doubanProxy;
              next.doubanImageProxy =
                state.doubanImageProxy || siteConfig.doubanImageProxy;
            }
          }
          return next;
        }),

      setBlockAdEnabled: (enabled) => {
        set({ blockAdEnabled: enabled });
        syncUserPreferences({ blockAdEnabled: enabled });
      },

      setSkipConfig: (config) => {
        set({ skipConfig: config });
        syncUserPreferences({ skipConfig: config });
      },

      setAllDanmakuSourcesEnabled: (enabled) =>
        set((state) => ({
          danmakuSources: state.danmakuSources.map((source) => ({
            ...source,
            enabled,
          })),
        })),

      hasEnabledDanmakuSources: () => {
        const state = get();
        return state.danmakuSources.some((source) => source.enabled);
      },

      setDoubanProxy: (url) => set({ doubanProxy: url }),
      setDoubanImageProxy: (url) => set({ doubanImageProxy: url }),

      toggleSource: (id, type) =>
        set((state) => {
          const key = type === "video" ? "videoSources" : "danmakuSources";
          return {
            [key]: state[key].map((source) =>
              source.id === id ? { ...source, enabled: !source.enabled } : source,
            ),
          };
        }),

      addSource: (source, type) =>
        set((state) => {
          const key = type === "video" ? "videoSources" : "danmakuSources";
          const newSource = {
            ...source,
            id: Date.now().toString(),
            enabled: true,
          };
          return {
            [key]: [...state[key], newSource],
          };
        }),

      updateSource: (id, updatedData, type) =>
        set((state) => {
          const key = type === "video" ? "videoSources" : "danmakuSources";
          return {
            [key]: state[key].map((source) =>
              source.id === id ? { ...source, ...updatedData } : source,
            ),
          };
        }),

      removeSource: (id, type) =>
        set((state) => {
          const key = type === "video" ? "videoSources" : "danmakuSources";
          return {
            [key]: state[key].filter((source) => source.id !== id),
          };
        }),

      moveSource: (id, direction, type) =>
        set((state) => {
          const key = type === "video" ? "videoSources" : "danmakuSources";
          const sources = [...state[key]];
          const index = sources.findIndex((s) => s.id === id);

          if (index === -1) return state;

          const newIndex = direction === "up" ? index - 1 : index + 1;

          if (newIndex < 0 || newIndex >= sources.length) return state;

          [sources[index], sources[newIndex]] = [
            sources[newIndex],
            sources[index],
          ];

          return { [key]: sources };
        }),

      resetToDefaults: (type) =>
        set(() => {
          if (type === "video") {
            return { videoSources: DEFAULT_VIDEO_SOURCES };
          } else if (type === "danmaku") {
            return { danmakuSources: DEFAULT_DANMAKU_SOURCES };
          } else {
            return {
              videoSources: DEFAULT_VIDEO_SOURCES,
              danmakuSources: DEFAULT_DANMAKU_SOURCES,
            };
          }
        }),

      exportSettings: () => {
        const state = get();
        return {
          videoSources: state.videoSources,
          danmakuSources: state.danmakuSources,
          exportDate: new Date().toISOString(),
        };
      },

      importSettings: (data) =>
        set(() => {
          let videoSources = DEFAULT_VIDEO_SOURCES;
          if (Array.isArray(data.videoSources)) {
            videoSources = data.videoSources
              .map((source, index) => ({
                id: Date.now().toString() + index,
                name: source.name || source.Name || "",
                key: source.key || source.Key || "",
                url: source.url || source.URL || "",
                description: source.description || source.Description || "",
                enabled: true,
                type: "video",
              }))
              .filter((s) => s.name && s.url);
          }

          let danmakuSources = [];
          if (
            Array.isArray(data.danmakuSources) &&
            data.danmakuSources.length > 0
          ) {
            const source = data.danmakuSources[0];
            if (source.name || source.url) {
              danmakuSources = [
                {
                  id: Date.now().toString() + "d",
                  name: source.name || source.Name || "",
                  url: source.url || source.URL || "",
                  enabled: true,
                  type: "danmaku",
                },
              ];
            }
          }

          return {
            videoSources:
              videoSources.length > 0 ? videoSources : DEFAULT_VIDEO_SOURCES,
            danmakuSources,
          };
        }),
    }),
    {
      name: "nexttv-settings",
    },
  ),
);
