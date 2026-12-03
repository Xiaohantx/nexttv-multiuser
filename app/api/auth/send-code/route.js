import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import {
  createEmailVerificationCode,
  deleteEmailVerificationCodeById,
  findUserByEmail,
  getSiteConfig,
  normalizeEmail,
} from "@/lib/db";
import { isSmtpConfigured, sendVerificationCodeEmail } from "@/lib/mailer";

export async function POST(request) {
  let createdId = null;
  try {
    if (!isSmtpConfigured()) {
      return NextResponse.json(
        { error: "站点尚未配置邮件服务" },
        { status: 503 },
      );
    }

    const body = await request.json();
    const purpose = String(body?.purpose || "").trim();
    if (!["register", "reset_password", "bind_email"].includes(purpose)) {
      return NextResponse.json(
        { error: "不支持的验证码用途" },
        { status: 400 },
      );
    }

    const email = normalizeEmail(body?.email);
    const siteConfig = getSiteConfig();
    let userId = null;

    if (purpose === "register") {
      if (!siteConfig.allowRegistration) {
        return NextResponse.json(
          { error: "当前站点已关闭自助注册" },
          { status: 403 },
        );
      }
      if (findUserByEmail(email)) {
        return NextResponse.json(
          { error: "该邮箱已被注册，请直接登录或找回密码" },
          { status: 409 },
        );
      }
    } else if (purpose === "reset_password") {
      const targetUser = findUserByEmail(email);
      if (!targetUser) {
        return NextResponse.json(
          { error: "该邮箱未绑定任何账户" },
          { status: 404 },
        );
      }
      if (targetUser.disabled) {
        return NextResponse.json(
          { error: "该账户已被管理员禁用" },
          { status: 403 },
        );
      }
      userId = targetUser.id;
    } else if (purpose === "bind_email") {
      const auth = await requireAuth();
      if (auth.errorResponse) return auth.errorResponse;
      const existing = findUserByEmail(email);
      if (existing && Number(existing.id) !== Number(auth.user.id)) {
        return NextResponse.json(
          { error: "该邮箱已被其他账户绑定" },
          { status: 409 },
        );
      }
      userId = auth.user.id;
    }

    const created = createEmailVerificationCode({ email, purpose, userId });
    createdId = created.id;

    await sendVerificationCodeEmail({
      to: email,
      code: created.code,
      purpose,
      siteName: siteConfig.siteName,
    });

    return NextResponse.json({
      ok: true,
      cooldownSeconds: 60,
      expiresAt: created.expiresAt,
    });
  } catch (error) {
    if (createdId) {
      deleteEmailVerificationCodeById(createdId);
    }
    const rawMsg = error?.message || "发送验证码失败";
    const isMailTransportError =
      /timeout|ECONN|ETIMEDOUT|ENOTFOUND|EAUTH|socket|greeting/i.test(rawMsg);
    if (isMailTransportError) {
      console.error("[send-code] SMTP delivery failed:", rawMsg);
    }
    const msg = isMailTransportError
      ? "邮件服务暂时无法连接，验证码发送失败，请稍后重试或联系管理员"
      : rawMsg;
    const status = isMailTransportError
      ? 502
      : msg.includes("过于频繁") || msg.includes("过多")
        ? 429
        : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
