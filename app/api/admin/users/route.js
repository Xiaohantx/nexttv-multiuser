import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-server";
import { createUser, listUsersWithStats } from "@/lib/db";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json(
    { users: listUsersWithStats() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const requestedRole = body?.role === "admin" ? "admin" : "user";
    if (requestedRole === "admin" && auth.user.role !== "owner") {
      return NextResponse.json(
        { error: "仅站长可创建管理员账户" },
        { status: 403 },
      );
    }
    const user = await createUser({
      username: body?.username,
      password: body?.password,
      role: requestedRole,
    });
    return NextResponse.json({ ok: true, user }, { status: 201 });
  } catch (error) {
    const msg = error?.message || "创建用户失败";
    const status = msg.includes("已存在") ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
