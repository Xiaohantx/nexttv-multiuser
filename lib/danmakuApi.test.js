import { afterEach, describe, expect, test } from "bun:test";
import { createDanmakuLoader, createDanmakuLoaderDirect, normalizeDanmakuList } from "./danmakuApi";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("danmakuApi multi-source fallback & format support", () => {
  test("createDanmakuLoader falls back from /api/v2/douban 404 to POST /api/v2/match and /api/v2/comment", async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      calls.push(`${init.method || "GET"} ${target}`);
      if (target.includes("/api/v2/douban")) {
        return new Response("Not found", { status: 404 });
      }
      if (target.endsWith("/api/v2/match")) {
        const body = JSON.parse(String(init.body || "{}"));
        expect(body.fileName).toBe("庆余年 S01E02");
        return new Response(JSON.stringify({ matches: [{ episodeId: 9002 }] }), { status: 200 });
      }
      if (target.includes("/api/v2/comment/9002")) {
        return new Response(
          JSON.stringify({ danmuku: [{ text: "测试弹幕", time: 1.5, mode: 0, color: "#ffffff" }] }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const loader = createDanmakuLoader(
      [{ id: "1", name: "Primary", url: "https://danmu.test/87654321/", enabled: true }],
      "35465232",
      "第02集",
      1,
      false,
      "庆余年",
    );

    const list = await loader();
    expect(list).toHaveLength(1);
    expect(list[0].text).toBe("测试弹幕");
    expect(calls[0]).toBe("GET https://danmu.test/87654321/api/v2/douban?douban_id=35465232&episode_number=2&format=artplayer.json");
    expect(calls[1]).toBe("POST https://danmu.test/87654321/api/v2/match");
    expect(calls[2]).toBe("GET https://danmu.test/87654321/api/v2/comment/9002?format=artplayer.json");
  });

  test("createDanmakuLoader falls back across multiple enabled sources and normalizes DanDanPlay comments", async () => {
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target.startsWith("https://bad.test")) {
        throw new Error("Connection reset");
      }
      if (target.endsWith("/api/v2/match")) {
        return new Response(JSON.stringify({ matches: [{ episodeId: 77 }] }), { status: 200 });
      }
      if (target.includes("https://backup.test/api/v2/comment/77")) {
        return new Response(
          JSON.stringify({
            comments: [
              { p: "12.5,5,16711680,user1", m: "顶部红字" },
              { p: "25,1,16777215,user2", m: "滚动白字" },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const loader = createDanmakuLoader(
      [
        { id: "bad", name: "Bad", url: "https://bad.test", enabled: true },
        { id: "backup", name: "Backup", url: "https://backup.test", enabled: true },
      ],
      "",
      "正片",
      0,
      true,
      "流浪地球",
    );

    const list = await loader();
    expect(list).toEqual([
      { text: "顶部红字", time: 12.5, mode: 1, color: "#ff0000", border: false },
      { text: "滚动白字", time: 25, mode: 0, color: "#ffffff", border: false },
    ]);
  });

  test("createDanmakuLoaderDirect tries preferred source URL first and falls back to remaining enabled sources", async () => {
    const urls = [];
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      if (String(url).startsWith("https://pref.test")) {
        return new Response("timeout", { status: 504 });
      }
      return new Response(JSON.stringify({ danmuku: [{ text: "fallback ok", time: 2, mode: 0, color: "#fff" }] }), { status: 200 });
    };

    const loader = createDanmakuLoaderDirect(
      [{ id: "s2", url: "https://fallback.test", enabled: true }],
      555,
      "https://pref.test/",
    );

    const list = await loader();
    expect(list).toHaveLength(1);
    expect(list[0].text).toBe("fallback ok");
    expect(urls).toEqual([
      "https://pref.test/api/v2/comment/555?format=artplayer.json",
      "https://fallback.test/api/v2/comment/555?format=artplayer.json",
    ]);
    expect(normalizeDanmakuList(null)).toEqual([]);
  });
});
