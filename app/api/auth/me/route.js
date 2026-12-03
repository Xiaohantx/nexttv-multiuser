import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-server";

export async function GET() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json(
    { user: auth.user },
    { headers: { "Cache-Control": "no-store" } },
  );
}
