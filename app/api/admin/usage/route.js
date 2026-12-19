import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-server";
import { getDb } from "@/lib/db";
import { queryZenavoUsage, ZenavoUsageError } from "@/lib/zenavo-usage";

const QUERY_PARAM_KEYS = [
  "serviceId",
  "bucketSeconds",
  "from",
  "to",
  "page",
  "pageSize",
];

export async function GET(request) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const searchParams = new URL(request.url).searchParams;
    const rawParams = {};
    for (const key of QUERY_PARAM_KEYS) {
      if (searchParams.has(key)) {
        rawParams[key] = searchParams.get(key);
      }
    }
    const data = queryZenavoUsage(getDb(), rawParams);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (
      error instanceof ZenavoUsageError &&
      error.code === "INVALID_QUERY_PARAM"
    ) {
      return NextResponse.json(
        { error: error.message, code: "INVALID_QUERY_PARAM" },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    return NextResponse.json(
      { error: "查询用量数据失败", code: "INTERNAL_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
