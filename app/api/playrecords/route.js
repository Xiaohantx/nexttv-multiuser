import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import {
  deleteUserPlayHistory,
  getUserPlayHistory,
  upsertUserPlayHistory,
} from "@/lib/db";
import { normalizeSaveTimeMs, splitCompositeKey } from "@/lib/selene-sources";

function toSelenePlayRecord(record) {
  return {
    title: record.title || "",
    source_name: record.source_name || record.source || "",
    year: record.year || "",
    cover: record.poster || "",
    index: Math.max(1, (Number(record.currentEpisodeIndex) || 0) + 1),
    total_episodes: Math.max(1, Number(record.totalEpisodes) || 1),
    play_time: Math.max(0, Number(record.currentTime) || 0),
    total_time: Math.max(0, Number(record.duration) || 0),
    save_time: Number(record.updatedAt) || Date.now(),
    search_title: record.title || "",
  };
}

export async function GET() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const records = getUserPlayHistory(auth.user.id);
  const map = {};
  for (const r of records) {
    map[`${r.source}+${r.id}`] = toSelenePlayRecord(r);
  }
  return NextResponse.json(map, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const parts = splitCompositeKey(body?.key);
    const record = body?.record;
    if (!parts || !record || typeof record !== "object") {
      return NextResponse.json(
        { error: "Invalid key or record" },
        { status: 400 },
      );
    }

    const totalEpisodes = Math.max(1, Math.floor(Number(record.total_episodes) || 1));
    const currentEpisodeIndex = Math.max(0, (Math.floor(Number(record.index)) || 1) - 1);
    const playTime = Math.max(0, Math.floor(Number(record.play_time) || 0));
    const totalTime = Math.max(0, Math.floor(Number(record.total_time) || 0));

    upsertUserPlayHistory(auth.user.id, {
      source: parts.source,
      id: parts.id,
      source_name: record.source_name || parts.source,
      title: record.title || record.search_title || "",
      poster: record.cover || "",
      year: record.year || "",
      currentEpisodeIndex,
      totalEpisodes,
      currentTime: playTime,
      duration: totalTime,
      progress: totalTime > 0 ? (playTime / totalTime) * 100 : 0,
      updatedAt: normalizeSaveTimeMs(record.save_time),
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "保存播放记录失败" },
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
    deleteUserPlayHistory(auth.user.id, parts.source, parts.id);
  } else {
    deleteUserPlayHistory(auth.user.id);
  }
  return NextResponse.json({ success: true });
}
