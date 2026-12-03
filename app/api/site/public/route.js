import { connection, NextResponse } from "next/server";
import { getSiteConfig } from "@/lib/db";
import { isSmtpConfigured } from "@/lib/mailer";

export async function GET() {
  await connection();
  const config = getSiteConfig();
  return NextResponse.json(
    {
      siteName: config.siteName,
      siteTitle: config.siteTitle || config.siteName,
      siteSubtitle: config.siteSubtitle || "让观影回归简单",
      announcement: config.announcement,
      allowRegistration: Boolean(config.allowRegistration),
      requireEmailVerification: Boolean(config.requireEmailVerification),
      emailEnabled: isSmtpConfigured(),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    },
  );
}
