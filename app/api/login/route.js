import { NextResponse } from "next/server";
import { findUserByIdentifier, verifyPassword } from "@/lib/db";
import { setSeleneAuthCookie } from "@/lib/session";

export async function POST(request) {
  try {
    const body = await request.json();
    const username = String(body?.username || "").trim();
    const password = String(body?.password || "");

    if (!username || !password) {
      return NextResponse.json(
        { error: "用户名或密码不能为空" },
        { status: 401 },
      );
    }

    const user = findUserByIdentifier(username);
    if (!user || user.disabled) {
      return NextResponse.json(
        { error: user?.disabled ? "该账户已被管理员禁用" : "用户名或密码错误" },
        { status: 401 },
      );
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      return NextResponse.json(
        { error: "用户名或密码错误" },
        { status: 401 },
      );
    }

    const response = NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email || null,
        emailVerified: Boolean(user.email_verified),
        role: user.role,
      },
    });
    await setSeleneAuthCookie(response, user, request.headers);
    return response;
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "服务器错误" },
      { status: 500 },
    );
  }
}
