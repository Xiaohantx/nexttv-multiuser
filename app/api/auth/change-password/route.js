import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { changeOwnPassword } from "@/lib/db";
import { createSession } from "@/lib/session";

export async function POST(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const currentPassword = String(body?.currentPassword || "");
    const newPassword = String(body?.newPassword || "");

    const updated = await changeOwnPassword(
      auth.user.id,
      currentPassword,
      newPassword,
    );
    await createSession(updated);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const msg = error?.message || "修改密码失败";
    const status = msg.includes("不正确") ? 403 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
