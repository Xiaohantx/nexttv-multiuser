import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-server";
import { getSiteConfig, updateSiteConfig } from "@/lib/db";
import { getSmtpPublicStatus } from "@/lib/mailer";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json(
    { siteConfig: getSiteConfig(), smtpStatus: getSmtpPublicStatus() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(request) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json();
    const siteConfig = updateSiteConfig(body || {});
    return NextResponse.json({
      ok: true,
      siteConfig,
      smtpStatus: getSmtpPublicStatus(),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "保存网站配置失败" },
      { status: 400 },
    );
  }
}
