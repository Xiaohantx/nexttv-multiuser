import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import {
  deleteUserSearchHistory,
  getUserSearchHistory,
  upsertUserSearchHistory,
} from "@/lib/db";

export async function GET() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json(
    { searchHistory: getUserSearchHistory(auth.user.id) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const searchHistory = upsertUserSearchHistory(auth.user.id, body?.keyword);
    return NextResponse.json({ ok: true, searchHistory });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "保存搜索记录失败" },
      { status: 400 },
    );
  }
}

export async function DELETE(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const clearAll = searchParams.get("all") === "1";
  const keyword = searchParams.get("keyword");

  const searchHistory = clearAll
    ? deleteUserSearchHistory(auth.user.id)
    : deleteUserSearchHistory(auth.user.id, keyword);

  return NextResponse.json({ ok: true, searchHistory });
}
