import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";
import { getSiteConfig } from "@/lib/db";

export async function GET() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const cfg = getSiteConfig();
  const list = (cfg.videoSources || []).map((s) => ({
    key: s.key || s.id,
    name: s.name,
    api: s.url,
    detail: s.url,
    from: "custom",
    disabled: s.enabled === false,
  }));

  return NextResponse.json(list, {
    headers: { "Cache-Control": "no-store" },
  });
}
