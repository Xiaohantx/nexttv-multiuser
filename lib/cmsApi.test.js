import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { getVideoDetail, searchVideos } from "./cmsApi";
import { parseCmsResponse } from "./cmsResponse";

const originalFetch = globalThis.fetch;
const source = { id: "one", key: "one", name: "Test source", url: "https://example.test/api", enabled: true };

afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

describe("影片 ID 从搜索到详情的传递", () => {
  for (const id of ["7", "629659042301607941"]) {
    test(`影片 ID ${id} 在代理、搜索和详情请求中保持精确字符串`, async () => {
      const raw = `{"pagecount":1,"list":[{"vod_id":${id},"vod_name":"Film","vod_play_url":"正片$https://example.test/video.m3u8"}]}`;
      globalThis.fetch = mock(() => Promise.resolve(new Response(JSON.stringify(parseCmsResponse(raw)))));

      const result = await searchVideos("film", [source]);
      expect(result.results[0].id).toBe(id);
      const detail = await getVideoDetail(result.results[0].id, source.key, source.name, source.url);
      const detailUrl = new URL(globalThis.fetch.mock.calls[1][0], "https://nexttv.test").searchParams.get("apiUrl");
      expect(new URL(detailUrl).searchParams.get("ids")).toBe(id);
      expect(detail.id).toBe(id);
      expect(detail.episodes).toEqual(["https://example.test/video.m3u8"]);
    });
  }
});

describe("search request lifecycle", () => {
  test("cancels every in-flight request when the list becomes hidden", async () => {
    const signals = [];
    const errors = spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = mock((_url, options) => new Promise((_resolve, reject) => {
      signals.push(options.signal);
      options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    const controller = new AbortController();
    const request = searchVideos("film", [source, { ...source, key: "two" }], 2, undefined, controller.signal);
    controller.abort();
    const result = await request;
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(result.results).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  test("passes an already-aborted signal to fetch without logging a timeout", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = mock((_url, options) => {
      expect(options.signal.aborted).toBe(true);
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    });
    const controller = new AbortController();
    controller.abort();
    await searchVideos("film", [source], 1, source.key, controller.signal);
    expect(errors).not.toHaveBeenCalled();
  });

  test("retains normal search results and pagination with a cancellation signal", async () => {
    globalThis.fetch = mock(() => Promise.resolve(new Response(JSON.stringify({
      pagecount: 4,
      list: [{ vod_id: 7, vod_name: "Film", vod_play_url: "Episode$https://example.test/video.m3u8" }],
    }))));
    const result = await searchVideos("film", [source], 3, source.key, new AbortController().signal);
    expect(result.results[0].id).toBe("7");
    expect(result.results[0].source).toBe("one");
    expect(result.pageCount).toBe(4);
    expect(result.failed).toBe(false);
    const apiUrl = new URL(globalThis.fetch.mock.calls[0][0], "https://nexttv.test").searchParams.get("apiUrl");
    expect(apiUrl).toBe("https://example.test/api?ac=detail&wd=film&pg=3");
  });

  test("prioritizes short-drama sources on all-source search and supports .m3u8 query params", async () => {
    const sources = [
      { id: "dytt", key: "dytt", name: "电影天堂", url: "https://a.test/api", enabled: true },
      { id: "mmdj", key: "mmdj", name: "魔都短剧", url: "https://b.test/api", enabled: true },
    ];
    const requestedUrls = [];
    globalThis.fetch = mock((url) => {
      requestedUrls.push(String(url));
      const isShort = String(url).includes("b.test");
      return Promise.resolve(new Response(JSON.stringify({
        pagecount: 1,
        list: isShort
          ? [{
              vod_id: 99,
              vod_name: "闪婚短剧",
              vod_play_url: "第1集$https://cdn.test/ep1.m3u8?token=abc",
              type_name: "短剧",
            }]
          : [],
      })));
    });

    const result = await searchVideos("闪婚", sources, 1, "all", new AbortController().signal, {
      preferShort: true,
    });
    expect(requestedUrls[0]).toContain("b.test");
    expect(result.results).toHaveLength(1);
    expect(result.results[0].source).toBe("mmdj");
    expect(result.results[0].type).toBe("short");
    expect(result.results[0].episodes[0]).toBe("https://cdn.test/ep1.m3u8?token=abc");
  });
});

describe("progressive search", () => {
  test("reports each source and refills slots without waiting for slower requests", async () => {
    const sources = Array.from({ length: 8 }, (_, index) => ({
      ...source,
      key: `s${index}`,
      url: `https://example.test/s${index}`,
    }));
    const pending = new Map();
    const progress = [];
    let active = 0;
    let peak = 0;
    const started = new Map();
    const [seventh, eighth] = ["s6", "s7"].map((key) =>
      new Promise((resolve) => started.set(key, resolve)),
    );
    globalThis.fetch = mock((url) => {
      const upstream = new URL(new URL(url, "https://nexttv.test").searchParams.get("apiUrl"));
      const key = upstream.pathname.slice(1);
      active += 1;
      peak = Math.max(active, peak);
      return new Promise((resolve) => {
        pending.set(key, () => {
          active -= 1;
          resolve(Response.json({ pagecount: key === "s6" ? 3 : 1, list: [] }));
        });
        started.get(key)?.();
      });
    });

    const search = searchVideos("film", sources, 1, undefined, undefined, {
      onSourceResult: (result) => progress.push(result.sourceKey),
    });
    expect([...pending.keys()]).toEqual(["s0", "s1", "s2", "s3", "s4", "s5"]);
    pending.get("s3")();
    await seventh;
    expect(progress).toEqual(["s3"]);
    expect(peak).toBe(6);
    pending.get("s6")();
    await eighth;
    for (const key of ["s0", "s1", "s2", "s4", "s5", "s7"]) pending.get(key)();
    expect((await search).failed).toBe(false);
    expect(progress).toHaveLength(8);
    expect(peak).toBe(6);
  });
});
