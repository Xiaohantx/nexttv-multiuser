import { NextResponse } from "next/server";
import {
  normalizeEmail,
  resetPasswordByEmail,
  verifyAndConsumeEmailCode,
} from "@/lib/db";

export async function POST(request) {
  try {
    const body = await request.json();
    const email = normalizeEmail(body?.email);
    const code = String(body?.code || "").trim();
    const newPassword = String(body?.newPassword || "");

    if (!newPassword || newPassword.length < 4) {
      return NextResponse.json(
        { error: "新密码长度至少为 4 位" },
        { status: 400 },
      );
    }

    verifyAndConsumeEmailCode({
      email,
      purpose: "reset_password",
      code,
    });

    await resetPasswordByEmail(email, newPassword);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const msg = error?.message || "重置密码失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
