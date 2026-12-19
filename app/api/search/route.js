import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { requireAuth } from "@/lib/auth-server";
import { getSiteConfig } from "@/lib/db";
import { parseCmsResponse } from "@/lib/cmsResponse";
import {
  buildMacCmsUrl,
  fetchMacCmsJson,
  mapMacCmsItemToSeleneResult,
} from "@/lib/selene-sources";

const getSearchData = unstable_cache(
  async (url) => {
    const response = await fetch(decodeURIComponent(url), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP error! Status: ${response.status}`);
    }

    return parseCmsResponse(await response.text());
  },
  ["search-api-string-ids"],
  {
    revalidate: 3600,
    tags: ["search"],
  },
);

async function runWithConcurrency(items, limit, worker) {
  const results = [];
  for (let i = 0; i < items.length; i += limit) {
    const batch = items.slice(i, i + limit);
    const settled = await Promise.allSettled(batch.map(worker));
    for (const entry of settled) {
      if (entry.status === "fulfilled" && Array.isArray(entry.value)) {
        results.push(...entry.value);
      }
    }
  }
  return results;
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  try {
    const apiUrl = searchParams.get("apiUrl");
    if (apiUrl) {
      const data = await getSearchData(apiUrl);
      return NextResponse.json(data);
    }

    const q = searchParams.get("q")?.trim();
    if (!q) {
      return NextResponse.json({ error: "缺少 apiUrl 或 q 参数" }, { status: 400 });
    }

    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;

    const cfg = getSiteConfig();
    const enabledSources = (cfg.videoSources || []).filter(
      (s) => s.enabled !== false && s.url,
    );

    const results = await runWithConcurrency(enabledSources, 6, async (src) => {
      const targetUrl = buildMacCmsUrl(src.url, { ac: "detail", wd: q });
      const data = await fetchMacCmsJson(targetUrl, 7000);
      if (!Array.isArray(data?.list)) return [];
      return data.list
        .map((item) => mapMacCmsItemToSeleneResult(item, src))
        .filter(Boolean);
    });

    return NextResponse.json({ results });
  } catch (error) {
    console.error("搜索 API 代理错误:", error);
    return NextResponse.json(
      { error: error.message || "服务器错误" },
      { status: 500 },
    );
  }
}
