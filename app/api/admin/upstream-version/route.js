import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-server";
import { resolveUpstreamBaseline } from "@/lib/upstream-baseline";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function withNoStore(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new NextResponse(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth?.errorResponse) {
      return withNoStore(auth.errorResponse);
    }

    const baseline = await resolveUpstreamBaseline();
    return NextResponse.json(
      {
        status: baseline.status,
        repo: baseline.repo,
        tag: baseline.tag,
        commit: baseline.commit,
        shortCommit: baseline.shortCommit,
        displayText: baseline.displayText,
        url: baseline.url,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    console.error("[upstream-version]", error?.code || "UNKNOWN");
    return NextResponse.json(
      { error: "版本信息暂不可用", code: "UPSTREAM_BASELINE_UNAVAILABLE" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
