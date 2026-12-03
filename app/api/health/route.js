import { connection, NextResponse } from "next/server";

export async function GET() {
  await connection();
  return NextResponse.json(
    { ok: true, status: "ok" },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
