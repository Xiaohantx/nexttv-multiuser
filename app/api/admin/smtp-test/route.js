import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-server";
import { getSiteConfig, normalizeEmail } from "@/lib/db";
import { isSmtpConfigured, sendTestEmail } from "@/lib/mailer";

export async function POST(request) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  if (!isSmtpConfigured()) {
    return NextResponse.json(
      { error: "站点尚未配置邮件服务环境变量" },
      { status: 503 },
    );
  }

  let to;
  try {
    const body = await request.json();
    to = normalizeEmail(body?.to);
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "请输入正确的邮箱地址" },
      { status: 400 },
    );
  }

  try {
    const siteConfig = getSiteConfig();
    await sendTestEmail({ to, siteName: siteConfig.siteName });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[smtp-test] failed:", error?.code || "", error?.message || error);
    return NextResponse.json(
      { error: error?.message || "测试邮件发送失败" },
      { status: 502 },
    );
  }
}
