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

const getDetailData = unstable_cache(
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
  ["detail-api-string-ids"],
  {
    revalidate: 3600,
    tags: ["detail"],
  },
);

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  try {
    const apiUrl = searchParams.get("apiUrl");
    if (apiUrl) {
      const data = await getDetailData(apiUrl);
      return NextResponse.json(data);
    }

    const sourceParam = searchParams.get("source")?.trim();
    const idParam = searchParams.get("id")?.trim();
    if (!sourceParam || !idParam) {
      return NextResponse.json(
        { error: "缺少 apiUrl 或 source/id 参数" },
        { status: 400 },
      );
    }

    const auth = await requireAuth();
    if (auth.errorResponse) return auth.errorResponse;

    const cfg = getSiteConfig();
    const targetSource = (cfg.videoSources || []).find(
      (s) =>
        s.key === sourceParam ||
        String(s.id) === sourceParam ||
        s.name === sourceParam,
    );
    if (!targetSource || !targetSource.url) {
      return NextResponse.json({ error: "未找到对应的视频源" }, { status: 404 });
    }

    const targetUrl = buildMacCmsUrl(targetSource.url, {
      ac: "detail",
      ids: idParam,
    });
    const data = await fetchMacCmsJson(targetUrl, 8000);
    const firstItem = Array.isArray(data?.list) ? data.list[0] : null;
    const mapped = mapMacCmsItemToSeleneResult(firstItem, targetSource);
    if (!mapped) {
      return NextResponse.json({ error: "未找到视频详情" }, { status: 404 });
    }

    return NextResponse.json(mapped);
  } catch (error) {
    console.error("详情 API 代理错误:", error);
    return NextResponse.json(
      { error: error.message || "服务器错误" },
      { status: 500 },
    );
  }
}
