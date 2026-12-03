import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import {
  deleteUserFavorite,
  getUserFavorites,
  upsertUserFavorite,
} from "@/lib/db";
import { normalizeSaveTimeMs, splitCompositeKey } from "@/lib/selene-sources";

function toSeleneFavorite(item) {
  return {
    title: item.title || "",
    source_name: item.source_name || item.source || "",
    year: item.year || "",
    cover: item.poster || "",
    total_episodes: Number(item.total_episodes || 0),
    save_time: Number(item.addedAt) || Date.now(),
    origin: item.type || "vod",
  };
}

export async function GET(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const items = getUserFavorites(auth.user.id);
  const { searchParams } = new URL(request.url);
  const key = searchParams.get("key");

  if (key) {
    const parts = splitCompositeKey(key);
    if (!parts) {
      return NextResponse.json({ error: "Invalid key format" }, { status: 400 });
    }
    const found = items.find(
      (f) => f.source === parts.source && String(f.id) === parts.id,
    );
    return NextResponse.json(found ? toSeleneFavorite(found) : null, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  const map = {};
  for (const item of items) {
    map[`${item.source}+${item.id}`] = toSeleneFavorite(item);
  }
  return NextResponse.json(map, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const parts = splitCompositeKey(body?.key);
    const favorite = body?.favorite;
    if (!parts || !favorite || typeof favorite !== "object") {
      return NextResponse.json(
        { error: "Invalid key or favorite" },
        { status: 400 },
      );
    }

    upsertUserFavorite(auth.user.id, {
      source: parts.source,
      id: parts.id,
      title: favorite.title || "",
      source_name: favorite.source_name || parts.source,
      year: favorite.year || "",
      total_episodes: Number(favorite.total_episodes || 0),
      poster: favorite.cover || "",
      type: favorite.origin || "vod",
      addedAt: normalizeSaveTimeMs(favorite.save_time),
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "保存收藏失败" },
      { status: 400 },
    );
  }
}

export async function DELETE(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const key = searchParams.get("key");
  if (key) {
    const parts = splitCompositeKey(key);
    if (!parts) {
      return NextResponse.json({ error: "Invalid key format" }, { status: 400 });
    }
    deleteUserFavorite(auth.user.id, parts.source, parts.id);
  } else {
    deleteUserFavorite(auth.user.id);
  }
  return NextResponse.json({ success: true });
}
