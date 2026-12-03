import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import {
  bindUserEmail,
  normalizeEmail,
  verifyAndConsumeEmailCode,
} from "@/lib/db";

export async function POST(request) {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const email = normalizeEmail(body?.email);
    const code = String(body?.code || "").trim();

    verifyAndConsumeEmailCode({
      email,
      purpose: "bind_email",
      code,
    });

    const user = bindUserEmail(auth.user.id, email);
    return NextResponse.json({ ok: true, user });
  } catch (error) {
    const msg = error?.message || "绑定邮箱失败";
    const status = msg.includes("已被") ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
