import { parseCmsResponse } from "@/lib/cmsResponse";

function stripHtmlTags(text) {
  if (!text) return "";
  return String(text)
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .trim();
}

export function splitCompositeKey(key) {
  const raw = String(key || "");
  const plusIdx = raw.indexOf("+");
  if (plusIdx <= 0 || plusIdx === raw.length - 1) return null;
  const source = raw.slice(0, plusIdx).trim();
  const id = raw.slice(plusIdx + 1).trim();
  if (!source || !id) return null;
  return { source, id };
}

export function normalizeSaveTimeMs(rawTime) {
  const num = Number(rawTime);
  if (!Number.isFinite(num) || num <= 0) return Date.now();
  return num > 1e12 ? Math.floor(num) : Math.floor(num * 1000);
}

export function parseVodPlayUrl(vodPlayUrl) {
  if (!vodPlayUrl || typeof vodPlayUrl !== "string") {
    return { episodes: [], episodes_titles: [] };
  }

  let bestM3u8Episodes = [];
  let bestM3u8Titles = [];
  let bestAnyEpisodes = [];
  let bestAnyTitles = [];

  for (const group of vodPlayUrl.split("$$$")) {
    const m3u8Episodes = [];
    const m3u8Titles = [];
    const anyEpisodes = [];
    const anyTitles = [];

    for (const item of group.split("#")) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      const dollarIdx = trimmed.indexOf("$");
      let epTitle = "";
      let epUrl = "";
      if (dollarIdx !== -1) {
        epTitle = trimmed.slice(0, dollarIdx).trim();
        epUrl = trimmed.slice(dollarIdx + 1).trim();
      } else {
        epUrl = trimmed;
      }

      if (!/^https?:\/\//i.test(epUrl)) continue;
      if (!epTitle) epTitle = `第${anyEpisodes.length + 1}集`;

      anyTitles.push(epTitle);
      anyEpisodes.push(epUrl);

      if (/\.m3u8(\?|#|$)/i.test(epUrl)) {
        m3u8Titles.push(epTitle);
        m3u8Episodes.push(epUrl);
      }
    }

    if (m3u8Episodes.length > bestM3u8Episodes.length) {
      bestM3u8Episodes = m3u8Episodes;
      bestM3u8Titles = m3u8Titles;
    }
    if (anyEpisodes.length > bestAnyEpisodes.length) {
      bestAnyEpisodes = anyEpisodes;
      bestAnyTitles = anyTitles;
    }
  }

  if (bestM3u8Episodes.length > 0) {
    return { episodes: bestM3u8Episodes, episodes_titles: bestM3u8Titles };
  }
  return { episodes: bestAnyEpisodes, episodes_titles: bestAnyTitles };
}

export function mapMacCmsItemToSeleneResult(item, sourceInfo) {
  if (!item || item.vod_id === undefined || item.vod_id === null) return null;
  const { episodes, episodes_titles } = parseVodPlayUrl(item.vod_play_url);
  if (episodes.length === 0) return null;

  const yearMatch = String(item.vod_year || "").match(/\d{4}/);
  const doubanIdNum = Number(item.vod_douban_id);
  return {
    id: String(item.vod_id),
    title: String(item.vod_name || "").trim().replace(/\s+/g, " "),
    poster: String(item.vod_pic || ""),
    episodes,
    episodes_titles,
    source: String(sourceInfo?.key || sourceInfo?.id || ""),
    source_name: String(sourceInfo?.name || ""),
    class: item.vod_class || null,
    year: yearMatch ? yearMatch[0] : "",
    desc: stripHtmlTags(item.vod_content || item.vod_blurb || ""),
    type_name: item.type_name || null,
    douban_id:
      Number.isInteger(doubanIdNum) && doubanIdNum > 0 ? doubanIdNum : null,
  };
}

export function buildMacCmsUrl(baseUrl, params) {
  const cleanBase = String(baseUrl || "").trim();
  const separator = cleanBase.includes("?") ? "&" : "?";
  const search = new URLSearchParams(params);
  return `${cleanBase}${separator}${search.toString()}`;
}

export async function fetchMacCmsJson(url, timeoutMs = 7000) {
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return parseCmsResponse(await response.text());
}
