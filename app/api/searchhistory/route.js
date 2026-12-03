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
  return NextResponse.json(getUserSearchHistory(auth.user.id), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const keyword = String(body?.keyword || "").trim();
    if (!keyword) {
      return NextResponse.json({ error: "缺少 keyword" }, { status: 400 });
    }
    return NextResponse.json(upsertUserSearchHistory(auth.user.id, keyword));
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "保存搜索历史失败" },
      { status: 400 },
    );
  }
}

export async function DELETE(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const keyword = searchParams.get("keyword");
  deleteUserSearchHistory(auth.user.id, keyword || null);
  return NextResponse.json({ success: true });
}
