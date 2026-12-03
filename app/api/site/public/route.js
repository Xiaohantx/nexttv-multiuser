import { NextResponse } from "next/server";
import { getSiteConfig } from "@/lib/db";

export async function GET() {
  const config = getSiteConfig();
  return NextResponse.json(
    {
      siteName: config.siteName,
      announcement: config.announcement,
      allowRegistration: config.allowRegistration,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
