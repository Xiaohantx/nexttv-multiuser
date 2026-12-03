'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

const lastSyncTimes = new Map();
const pendingRecords = new Map();
const SYNC_THROTTLE_MS = 4000;

function sendHistoryRecord(record, keepalive = false) {
  if (typeof window === 'undefined' || !record?.source || record?.id === undefined) return;
  fetch('/api/user/history', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(record),
    keepalive,
  }).catch(() => {});
}

export function flushPendingHistorySync() {
  if (pendingRecords.size === 0) return;
  for (const [key, record] of pendingRecords.entries()) {
    lastSyncTimes.set(key, Date.now());
    sendHistoryRecord(record, true);
    pendingRecords.delete(key);
  }
}

export const usePlayHistoryStore = create(
  persist(
    (set, get) => ({
      playHistory: [],

      hydrateFromServer: (items) => {
        lastSyncTimes.clear();
        pendingRecords.clear();
        set({
          playHistory: Array.isArray(items) ? items : [],
        });
      },

      addPlayRecord: (record) => {
        const {
          source,
          source_name,
          id,
          title,
          poster,
          year,
          currentEpisodeIndex,
          totalEpisodes,
          currentTime,
          duration,
        } = record;

        const key = `${source}-${id}`;
        const newRecord = {
          source,
          source_name,
          id,
          title,
          poster,
          year,
          currentEpisodeIndex,
          totalEpisodes,
          currentTime: Math.floor(currentTime),
          duration: Math.floor(duration),
          progress: duration > 0 ? (currentTime / duration) * 100 : 0,
          updatedAt: Date.now(),
        };

        set((state) => {
          const filteredHistory = state.playHistory.filter(
            (item) => `${item.source}-${item.id}` !== key
          );
          return {
            playHistory: [newRecord, ...filteredHistory].slice(0, 50),
          };
        });

        const now = Date.now();
        const lastSynced = lastSyncTimes.get(key) || 0;
        if (now - lastSynced >= SYNC_THROTTLE_MS) {
          lastSyncTimes.set(key, now);
          pendingRecords.delete(key);
          sendHistoryRecord(newRecord, false);
        } else {
          pendingRecords.set(key, newRecord);
        }
      },

      removePlayRecord: (source, id) => {
        const key = `${source}-${id}`;
        pendingRecords.delete(key);
        set((state) => ({
          playHistory: state.playHistory.filter(
            (item) => !(item.source === source && item.id === id)
          ),
        }));
        if (typeof window !== 'undefined') {
          const params = new URLSearchParams({
            source: String(source),
            id: String(id),
          });
          fetch(`/api/user/history?${params.toString()}`, {
            method: 'DELETE',
          }).catch(() => {});
        }
      },

      clearPlayHistory: () => {
        pendingRecords.clear();
        set({ playHistory: [] });
        if (typeof window !== 'undefined') {
          fetch('/api/user/history?all=1', { method: 'DELETE' }).catch(() => {});
        }
      },

      getPlayRecord: (source, id) => {
        const state = get();
        return state.playHistory.find(
          (item) => item.source === source && item.id === id
        );
      },
    }),
    {
      name: 'NextTV-play-history',
    }
  )
);
