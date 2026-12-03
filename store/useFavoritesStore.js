'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const useFavoritesStore = create(
  persist(
    (set, get) => ({
      favorites: [],

      hydrateFromServer: (items) =>
        set({ favorites: Array.isArray(items) ? items : [] }),

      addFavorite: (item) => {
        const { source, id, title, type, genre, poster } = item;
        const exists = get().favorites.some(
          (fav) => fav.source === source && fav.id === id
        );
        if (exists) return;

        const newFavorite = {
          source,
          id,
          title,
          type,
          genre,
          poster,
          addedAt: Date.now(),
        };

        set((state) => ({
          favorites: [newFavorite, ...state.favorites],
        }));

        if (typeof window !== 'undefined') {
          fetch('/api/user/favorites', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newFavorite),
          }).catch(() => {});
        }
      },

      removeFavorite: (source, id) => {
        set((state) => ({
          favorites: state.favorites.filter(
            (fav) => !(fav.source === source && fav.id === id)
          ),
        }));
        if (typeof window !== 'undefined') {
          const params = new URLSearchParams({
            source: String(source),
            id: String(id),
          });
          fetch(`/api/user/favorites?${params.toString()}`, {
            method: 'DELETE',
          }).catch(() => {});
        }
      },

      toggleFavorite: (item) => {
        const state = get();
        const { source, id } = item;
        const existingIndex = state.favorites.findIndex(
          (fav) => fav.source === source && fav.id === id
        );

        if (existingIndex !== -1) {
          state.removeFavorite(source, id);
          return false;
        }
        state.addFavorite(item);
        return true;
      },

      clearFavorites: () => {
        set({ favorites: [] });
        if (typeof window !== 'undefined') {
          fetch('/api/user/favorites?all=1', { method: 'DELETE' }).catch(() => {});
        }
      },
    }),
    {
      name: 'NextTV-favorites',
    }
  )
);
