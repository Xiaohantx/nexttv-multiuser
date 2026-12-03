import { NextResponse } from "next/server";
import { findUserByIdentifier, verifyPassword } from "@/lib/db";
import { createSession } from "@/lib/session";

export async function POST(request) {
  try {
    const body = await request.json();
    const username = String(body?.username || "").trim();
    const password = String(body?.password || "");

    if (!username || !password) {
      return NextResponse.json(
        { error: "请输入用户名和密码" },
        { status: 400 },
      );
    }

    const user = findUserByIdentifier(username);
    if (!user) {
      return NextResponse.json(
        { error: "用户名或密码错误" },
        { status: 401 },
      );
    }
    if (user.disabled) {
      return NextResponse.json(
        { error: "该账户已被管理员禁用" },
        { status: 403 },
      );
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      return NextResponse.json(
        { error: "用户名或密码错误" },
        { status: 401 },
      );
    }

    await createSession(user);
    return NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email || null,
        emailVerified: Boolean(user.email_verified),
        role: user.role,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "登录失败" },
      { status: 500 },
    );
  }
}
