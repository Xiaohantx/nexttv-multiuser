import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { getUserPreferences, upsertUserPreferences } from "@/lib/db";

export async function GET() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json(
    { preferences: getUserPreferences(auth.user.id) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const preferences = upsertUserPreferences(auth.user.id, body || {});
    return NextResponse.json({ ok: true, preferences });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "保存个人偏好失败" },
      { status: 400 },
    );
  }
}
