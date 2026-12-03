import { NextResponse } from "next/server";
import { createUser, findUserByUsername, getSiteConfig } from "@/lib/db";
import { createSession } from "@/lib/session";

export async function POST(request) {
  try {
    const config = getSiteConfig();
    if (!config.allowRegistration) {
      return NextResponse.json(
        { error: "当前站点已关闭自助注册，请联系管理员创建账户" },
        { status: 403 },
      );
    }

    const body = await request.json();
    const username = String(body?.username || "").trim();
    const password = String(body?.password || "");

    const created = await createUser({ username, password, role: "user" });
    const fullUser = findUserByUsername(created.username);
    await createSession(fullUser);

    return NextResponse.json({
      ok: true,
      user: {
        id: created.id,
        username: created.username,
        role: created.role,
      },
    });
  } catch (error) {
    const msg = error?.message || "注册失败";
    const status = msg.includes("已存在") ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
