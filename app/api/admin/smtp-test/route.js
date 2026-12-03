import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-server";
import { getSiteConfig, normalizeEmail } from "@/lib/db";
import { isSmtpConfigured, sendTestEmail } from "@/lib/mailer";

export async function POST(request) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    if (!isSmtpConfigured()) {
      return NextResponse.json(
        { error: "站点尚未配置 SMTP 环境变量" },
        { status: 503 },
      );
    }
    const body = await request.json();
    const to = normalizeEmail(body?.to);
    const siteConfig = getSiteConfig();
    await sendTestEmail({ to, siteName: siteConfig.siteName });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "测试邮件发送失败" },
      { status: 400 },
    );
  }
}
