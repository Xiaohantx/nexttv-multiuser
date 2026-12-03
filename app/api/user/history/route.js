import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import {
  deleteUserPlayHistory,
  getUserPlayHistory,
  upsertUserPlayHistory,
} from "@/lib/db";

export async function GET() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json(
    { playHistory: getUserPlayHistory(auth.user.id) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const playHistory = upsertUserPlayHistory(auth.user.id, body);
    return NextResponse.json({ ok: true, playHistory });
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
  const clearAll = searchParams.get("all") === "1";
  const source = searchParams.get("source");
  const id = searchParams.get("id");

  const playHistory = clearAll
    ? deleteUserPlayHistory(auth.user.id)
    : deleteUserPlayHistory(auth.user.id, source, id);

  return NextResponse.json({ ok: true, playHistory });
}
