import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import {
  getSiteConfig,
  getUserFavorites,
  getUserPlayHistory,
  getUserPreferences,
  getUserSearchHistory,
} from "@/lib/db";

export async function GET() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const userId = auth.user.id;
  return NextResponse.json(
    {
      user: auth.user,
      siteConfig: getSiteConfig(),
      playHistory: getUserPlayHistory(userId),
      favorites: getUserFavorites(userId),
      searchHistory: getUserSearchHistory(userId),
      preferences: getUserPreferences(userId),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
