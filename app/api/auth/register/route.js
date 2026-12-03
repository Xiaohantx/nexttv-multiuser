import { NextResponse } from "next/server";
import {
  createUser,
  findUserByUsername,
  getSiteConfig,
  normalizeEmail,
  verifyAndConsumeEmailCode,
} from "@/lib/db";
import { isSmtpConfigured } from "@/lib/mailer";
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
    const rawEmail = String(body?.email || "").trim();
    const code = String(body?.code || "").trim();

    const needEmailVerification =
      Boolean(config.requireEmailVerification) && isSmtpConfigured();

    let cleanEmail = null;
    let emailVerified = false;

    if (needEmailVerification) {
      cleanEmail = normalizeEmail(rawEmail);
      verifyAndConsumeEmailCode({
        email: cleanEmail,
        purpose: "register",
        code,
      });
      emailVerified = true;
    } else if (rawEmail) {
      cleanEmail = normalizeEmail(rawEmail);
    }

    const created = await createUser({
      username,
      password,
      role: "user",
      email: cleanEmail,
      emailVerified,
    });
    const fullUser = findUserByUsername(created.username);
    await createSession(fullUser);

    return NextResponse.json({
      ok: true,
      user: {
        id: created.id,
        username: created.username,
        email: created.email,
        emailVerified: created.emailVerified,
        role: created.role,
      },
    });
  } catch (error) {
    const msg = error?.message || "注册失败";
    const status = msg.includes("已存在") || msg.includes("已被") ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
