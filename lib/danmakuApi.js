/**
 * 弹幕相关 API 函数：支持多弹幕源按序回退、/api/v2/douban 自动回退至 POST /api/v2/match，
 * 以及 artplayer.json 与标准弹弹play comments 格式转换。
 */

import { extractEpisodeNumberFromTitle } from "@/lib/util";

const DANMAKU_FORMAT = "artplayer.json";
const DEFAULT_TIMEOUT_MS = 12000;
const SEARCH_TIMEOUT_MS = 15000;

export function normalizeDanmakuBaseUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

function addDanmakuFormat(url) {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}format=${DANMAKU_FORMAT}`;
}

function toHexColor(decimalColor) {
  const num = Number(decimalColor);
  if (!Number.isFinite(num) || num < 0) return "#ffffff";
  return `#${(num >>> 0).toString(16).padStart(6, "0").slice(-6)}`;
}

export function normalizeDanmakuList(data) {
  if (Array.isArray(data?.danmuku)) {
    return data.danmuku;
  }
  if (!Array.isArray(data?.comments)) {
    return [];
  }
  return data.comments
    .map((item) => {
      if (!item || typeof item.m !== "string") return null;
      const parts = String(item.p || "0,1,16777215").split(",");
      const time = Number(parts[0]) || 0;
      const dandanMode = Number(parts[1]) || 1;
      const mode = dandanMode === 5 ? 1 : dandanMode === 4 ? 2 : 0;
      const color = toHexColor(parts[2]);
      return {
        text: item.m,
        time,
        mode,
        color,
        border: false,
      };
    })
    .filter(Boolean);
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchCommentsFromSource(baseUrl, episodeId) {
  const cleanBase = normalizeDanmakuBaseUrl(baseUrl);
  if (!cleanBase || !episodeId) return [];
  const url = addDanmakuFormat(`${cleanBase}/api/v2/comment/${episodeId}`);
  const data = await fetchJsonWithTimeout(url);
  return normalizeDanmakuList(data);
}

export function createDanmakuLoader(
  danmakuSources,
  doubanId,
  episodeTitle,
  episodeIndex,
  isMovie,
  videoTitle = "",
) {
  const enabledSources = (danmakuSources || [])
    .filter((source) => source?.enabled && normalizeDanmakuBaseUrl(source.url));
  const cleanTitle = String(videoTitle || "").trim();

  if (enabledSources.length === 0 || (!doubanId && !cleanTitle)) {
    console.log("缺少必要的参数：豆瓣ID/片名 或 没有启用的弹幕源");
    return () => Promise.reject(new Error("缺少弹幕加载参数"));
  }

  let episodeNumber = episodeTitle
    ? extractEpisodeNumberFromTitle(episodeTitle, isMovie)
    : null;
  if (episodeNumber === null) {
    episodeNumber = (Number(episodeIndex) || 0) + 1;
    console.warn(
      `无法从标题 "${episodeTitle}" 中提取集数，使用索引 ${episodeNumber}`,
    );
  }
  return async () => {
    let lastError = null;
    let anySuccess = false;

    for (const source of enabledSources) {
      const baseUrl = normalizeDanmakuBaseUrl(source.url);
      if (doubanId) {
        const doubanUrl = addDanmakuFormat(
          `${baseUrl}/api/v2/douban?douban_id=${encodeURIComponent(doubanId)}&episode_number=${episodeNumber}`,
        );
        try {
          const data = await fetchJsonWithTimeout(doubanUrl);
          anySuccess = true;
          const list = normalizeDanmakuList(data);
          if (list.length > 0) {
            console.log(`成功从 ${source.name || baseUrl} 获取 ${list.length} 条弹幕`);
            return list;
          }
        } catch (error) {
          lastError = error;
          // 许多标准 danmu_api 节点未实现 /api/v2/douban，回退到 /api/v2/match
        }
      }

      if (cleanTitle) {
        const fileName = isMovie
          ? cleanTitle
          : `${cleanTitle} S01E${String(episodeNumber).padStart(2, "0")}`;
        try {
          const matchData = await fetchJsonWithTimeout(`${baseUrl}/api/v2/match`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileName }),
          });
          const episodeId = matchData?.matches?.[0]?.episodeId;
          if (episodeId) {
            try {
              const list = await fetchCommentsFromSource(baseUrl, episodeId);
              anySuccess = true;
              if (list.length > 0) {
                console.log(`通过自动匹配从 ${source.name || baseUrl} 获取 ${list.length} 条弹幕`);
                return list;
              }
            } catch (error) {
              lastError = error;
              console.warn(`弹幕源 ${source.name || baseUrl} 弹幕获取失败:`, error?.message || error);
            }
          } else {
            anySuccess = true;
          }
        } catch (error) {
          lastError = error;
          console.warn(`弹幕源 ${source.name || baseUrl} 自动匹配失败:`, error?.message || error);
        }
      }
    }

    if (anySuccess) return [];
    throw lastError || new Error("弹幕加载失败");
  };
}

export async function searchAnime(baseUrl, animeName) {
  const cleanBase = normalizeDanmakuBaseUrl(baseUrl);
  if (!cleanBase) return null;
  const apiUrl = addDanmakuFormat(
    `${cleanBase}/api/v2/search/anime?keyword=${encodeURIComponent(animeName)}`,
  );
  try {
    return await fetchJsonWithTimeout(
      apiUrl,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      },
      SEARCH_TIMEOUT_MS,
    );
  } catch (error) {
    console.error("搜索动漫失败:", error);
    return null;
  }
}

export async function getEpisodes(baseUrl, animeId) {
  const cleanBase = normalizeDanmakuBaseUrl(baseUrl);
  if (!cleanBase) return null;
  const apiUrl = addDanmakuFormat(`${cleanBase}/api/v2/bangumi/${animeId}`);
  try {
    return await fetchJsonWithTimeout(
      apiUrl,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      },
      SEARCH_TIMEOUT_MS,
    );
  } catch (error) {
    console.error("获取动漫集数失败:", error);
    return null;
  }
}

export function createDanmakuLoaderDirect(
  danmakuSources,
  episodeId,
  preferredSourceUrl = "",
) {
  const enabledUrls = (danmakuSources || [])
    .filter((source) => source?.enabled)
    .map((source) => normalizeDanmakuBaseUrl(source.url))
    .filter(Boolean);
  const preferred = normalizeDanmakuBaseUrl(preferredSourceUrl);
  const candidates = Array.from(
    new Set(preferred ? [preferred, ...enabledUrls] : enabledUrls),
  );
  if (!episodeId || candidates.length === 0) {
    return () => Promise.reject(new Error("缺少弹幕加载参数"));
  }

  return async () => {
    let lastError = null;
    let anySuccess = false;
    for (const baseUrl of candidates) {
      try {
        const list = await fetchCommentsFromSource(baseUrl, episodeId);
        anySuccess = true;
        console.log(`成功获取 ${list.length} 条弹幕`);
        return list;
      } catch (error) {
        lastError = error;
        console.error(`获取弹幕失败 (${baseUrl}):`, error);
      }
    }
    if (anySuccess) return [];
    throw lastError || new Error("弹幕加载失败");
  };
}
