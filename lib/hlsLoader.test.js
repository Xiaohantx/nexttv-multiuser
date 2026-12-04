import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import Hls, { LoaderContextType, PlaylistLevelType } from "hls.js";
import {
  CustomHlsJsLoader,
  configureHlsLoader,
  extractSegmentUrls,
  resetHlsPrefetch,
} from "./hlsLoader";

const originalFetch = globalThis.fetch;

function makeSource(size, seed = 0) {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    data[i] = (i + seed) % 251;
  }
  return data;
}

function rangeOf(header) {
  const match = String(header || "").match(/bytes=(\d+)-(\d+)/);
  if (!match) return null;
  return { start: Number(match[1]), end: Number(match[2]) };
}

function mediaContext(url, options = {}) {
  return {
    type: LoaderContextType.MEDIA_FRAGMENT,
    url,
    responseType: "arraybuffer",
    rangeStart: 0,
    rangeEnd: 0,
    frag: { type: PlaylistLevelType.MAIN, sn: 0 },
    part: null,
    headers: {},
    ...options,
  };
}

function runLoader(url, fetchImpl) {
  globalThis.fetch = fetchImpl;
  const loader = new CustomHlsJsLoader({});
  return new Promise((resolve, reject) => {
    loader.load(
      mediaContext(url),
      {},
      {
        onSuccess(response, stats, context) {
          resolve({ response, stats, context });
        },
        onError(error) {
          reject(new Error(`loader error: ${JSON.stringify(error)}`));
        },
        onTimeout() {
          reject(new Error("loader timeout"));
        },
      },
    );
  });
}

function feedPlaylist(playlistUrl, m3u8Text) {
  const loader = new CustomHlsJsLoader({});
  // 模拟 hls.js 拉取 level 播放列表成功后回调 onSuccess，注册分片序列
  const origSuperLoad = Object.getPrototypeOf(CustomHlsJsLoader.prototype).load;
  Object.getPrototypeOf(CustomHlsJsLoader.prototype).load = function (_ctx, _cfg, callbacks) {
    callbacks.onSuccess({ url: playlistUrl, data: m3u8Text }, {}, _ctx, null);
  };
  try {
    loader.load(
      { type: LoaderContextType.LEVEL, url: playlistUrl },
      {},
      {
        onSuccess() {},
        onError() {},
        onTimeout() {},
      },
    );
  } finally {
    Object.getPrototypeOf(CustomHlsJsLoader.prototype).load = origSuperLoad;
  }
}

beforeEach(() => {
  resetHlsPrefetch();
  configureHlsLoader({
    filterAds: false,
    parallelFragments: true,
    parts: 3,
    fragmentTimeoutMs: 20000,
    prefetchFragments: true,
    prefetchCount: 4,
    prefetchConcurrency: 3,
    maxCacheBytes: 48 * 1024 * 1024,
  });
});

afterEach(() => {
  resetHlsPrefetch();
  globalThis.fetch = originalFetch;
});

describe("extractSegmentUrls", () => {
  test("解析相对路径与绝对路径分片，忽略注释和嵌套 m3u8", () => {
    const m3u8 = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:6",
      "#EXTINF:6.0,",
      "seg0.ts",
      "#EXTINF:6.0,",
      "/media/seg1.ts?token=abc",
      "#EXTINF:6.0,",
      "https://cdn.test/seg2.ts",
    ].join("\n");

    const urls = extractSegmentUrls(m3u8, "https://video.test/hls/index.m3u8");
    expect(urls).toEqual([
      "https://video.test/hls/seg0.ts",
      "https://video.test/media/seg1.ts?token=abc",
      "https://cdn.test/seg2.ts",
    ]);
  });

  test("遇到 EXT-X-BYTERANGE 播放列表返回空数组跳过 URL 级预取", () => {
    const m3u8 = [
      "#EXTM3U",
      "#EXTINF:6.0,",
      "#EXT-X-BYTERANGE:1000@0",
      "main.ts",
    ].join("\n");

    expect(extractSegmentUrls(m3u8, "https://video.test/index.m3u8")).toEqual([]);
  });
});

describe("CustomHlsJsLoader parallel fragments", () => {
  test("拼接多个 Range 响应后字节完全一致", async () => {
    const source = makeSource(600 * 1024);
    const requests = [];

    const { response } = await runLoader("https://a.test/seg1.ts", async (url, init = {}) => {
      const range = rangeOf(init.headers?.Range);
      requests.push(range);
      if (!range) {
        return new Response(source, { status: 200 });
      }
      const slice = source.subarray(range.start, range.end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          "content-range": `bytes ${range.start}-${range.end}/${source.byteLength}`,
        },
      });
    });

    expect(requests.length).toBe(3);
    expect(requests[0]).toEqual({ start: 0, end: 65535 });

    const merged = Buffer.from(response.data);
    expect(merged.byteLength).toBe(source.byteLength);
    expect(merged.equals(Buffer.from(source))).toBe(true);
  });

  test("服务端忽略 Range 时直接使用全量响应，不重复请求", async () => {
    const source = makeSource(600 * 1024);
    let calls = 0;

    const { response } = await runLoader("https://b.test/seg1.ts", async () => {
      calls += 1;
      return new Response(source, { status: 200 });
    });

    expect(calls).toBe(1);
    expect(Buffer.from(response.data).equals(Buffer.from(source))).toBe(true);
  });

  test("分片小于并发阈值时退回单请求", async () => {
    const source = makeSource(100 * 1024);
    let calls = 0;

    const { response } = await runLoader("https://c.test/small.ts", async (url, init = {}) => {
      calls += 1;
      const range = rangeOf(init.headers?.Range);
      if (!range) {
        return new Response(source, { status: 200 });
      }
      return new Response(source.subarray(range.start, range.end + 1), {
        status: 206,
        headers: {
          "content-range": `bytes ${range.start}-${range.end}/${source.byteLength}`,
        },
      });
    });

    expect(calls).toBe(2);
    expect(Buffer.from(response.data).equals(Buffer.from(source))).toBe(true);
  });

  test("子请求挂起超时后回退单请求，不卡死", async () => {
    configureHlsLoader({ fragmentTimeoutMs: 80 });
    const source = makeSource(600 * 1024);

    const { response } = await runLoader("https://e.test/hang.ts", async (url, init = {}) => {
      const range = rangeOf(init.headers?.Range);
      if (range && range.start > 0) {
        // 模拟子请求挂起：只有被 abort 才会结束
        return new Promise((resolve, reject) => {
          const onAbort = () => reject(init.signal?.reason || new Error("aborted"));
          init.signal?.addEventListener("abort", onAbort, { once: true });
        });
      }
      if (range) {
        const slice = source.subarray(range.start, range.end + 1);
        return new Response(slice, {
          status: 206,
          headers: {
            "content-range": `bytes ${range.start}-${range.end}/${source.byteLength}`,
          },
        });
      }
      return new Response(source, { status: 200 });
    });

    expect(Buffer.from(response.data).equals(Buffer.from(source))).toBe(true);
  });
});

describe("CustomHlsJsLoader lookahead prefetch & LRU cache", () => {
  test("请求第 1 片时后台自动预取后续分片，后续命中内存零重复请求", async () => {
    configureHlsLoader({ parallelFragments: false, prefetchCount: 2, prefetchConcurrency: 2 });

    const m3u8 = [
      "#EXTM3U",
      "#EXTINF:6.0,",
      "seg0.ts",
      "#EXTINF:6.0,",
      "seg1.ts",
      "#EXTINF:6.0,",
      "seg2.ts",
    ].join("\n");
    feedPlaylist("https://p.test/index.m3u8", m3u8);

    const payloads = {
      "https://p.test/seg0.ts": makeSource(32 * 1024, 1),
      "https://p.test/seg1.ts": makeSource(32 * 1024, 2),
      "https://p.test/seg2.ts": makeSource(32 * 1024, 3),
    };
    const fetchCounts = new Map();

    const fetchImpl = async (url) => {
      fetchCounts.set(url, (fetchCounts.get(url) || 0) + 1);
      return new Response(payloads[url], { status: 200 });
    };

    const r0 = await runLoader("https://p.test/seg0.ts", fetchImpl);
    expect(Buffer.from(r0.response.data).equals(Buffer.from(payloads["https://p.test/seg0.ts"]))).toBe(true);

    // 等待后台预取完成
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchCounts.get("https://p.test/seg1.ts")).toBe(1);
    expect(fetchCounts.get("https://p.test/seg2.ts")).toBe(1);

    // 紧接着请求 seg1 / seg2 应直接命中缓存，不增加网络请求次数
    const r1 = await runLoader("https://p.test/seg1.ts", fetchImpl);
    const r2 = await runLoader("https://p.test/seg2.ts", fetchImpl);
    expect(Buffer.from(r1.response.data).equals(Buffer.from(payloads["https://p.test/seg1.ts"]))).toBe(true);
    expect(Buffer.from(r2.response.data).equals(Buffer.from(payloads["https://p.test/seg2.ts"]))).toBe(true);
    expect(fetchCounts.get("https://p.test/seg1.ts")).toBe(1);
    expect(fetchCounts.get("https://p.test/seg2.ts")).toBe(1);
  });

  test("正在预取中的分片被请求时复用 in-flight Promise，不重复发请求", async () => {
    configureHlsLoader({ parallelFragments: false, prefetchCount: 1, prefetchConcurrency: 1 });

    const m3u8 = [
      "#EXTM3U",
      "#EXTINF:6.0,",
      "seg0.ts",
      "#EXTINF:6.0,",
      "seg1.ts",
    ].join("\n");
    feedPlaylist("https://q.test/index.m3u8", m3u8);

    const seg0 = makeSource(16 * 1024, 10);
    const seg1 = makeSource(16 * 1024, 20);
    let releaseSeg1;
    let seg1Calls = 0;

    const fetchImpl = async (url) => {
      if (url.endsWith("seg0.ts")) {
        return new Response(seg0, { status: 200 });
      }
      seg1Calls += 1;
      await new Promise((resolve) => {
        releaseSeg1 = resolve;
      });
      return new Response(seg1, { status: 200 });
    };

    await runLoader("https://q.test/seg0.ts", fetchImpl);
    expect(seg1Calls).toBe(1);

    // seg1 仍在预取中，此时播放器立即请求 seg1
    const r1Promise = runLoader("https://q.test/seg1.ts", fetchImpl);
    releaseSeg1();
    const r1 = await r1Promise;

    expect(seg1Calls).toBe(1);
    expect(Buffer.from(r1.response.data).equals(Buffer.from(seg1))).toBe(true);
  });

  test("拖动进度条跳转后自动取消旧窗口内的在途预取", async () => {
    configureHlsLoader({ parallelFragments: false, prefetchCount: 1, prefetchConcurrency: 1 });

    const m3u8 = [
      "#EXTM3U",
      "#EXTINF:6.0,",
      "seg0.ts",
      "#EXTINF:6.0,",
      "seg1.ts",
      "#EXTINF:6.0,",
      "seg2.ts",
      "#EXTINF:6.0,",
      "seg3.ts",
    ].join("\n");
    feedPlaylist("https://s.test/index.m3u8", m3u8);

    let seg1Aborted = false;
    const fetchImpl = async (url, init = {}) => {
      if (url.endsWith("seg1.ts")) {
        return new Promise((resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            seg1Aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
      return new Response(makeSource(8 * 1024), { status: 200 });
    };

    await runLoader("https://s.test/seg0.ts", fetchImpl);
    // 跳转到 seg2，应取消 seg1 的后台预取
    await runLoader("https://s.test/seg2.ts", fetchImpl);
    expect(seg1Aborted).toBe(true);
  });
});

describe("hls.js loader contract", () => {
  test("hands byte ranges, init segments, parts, and alternate audio to the default loader", () => {
    const base = Hls.DefaultConfig.loader.prototype;
    const original = base.load;
    const passed = [];
    base.load = (context) => { passed.push(context); };
    try {
      const url = "https://contract.test/shared.mp4";
      const contexts = [
        mediaContext(url, { rangeStart: 0, rangeEnd: 100 }),
        mediaContext(url, { frag: { type: PlaylistLevelType.MAIN, sn: "initSegment" } }),
        mediaContext(url, { part: {} }),
        mediaContext(url, { frag: { type: PlaylistLevelType.AUDIO, sn: 0 } }),
        mediaContext(url, { headers: { "X-Source": "configured" } }),
      ];
      for (const context of contexts) {
        new CustomHlsJsLoader({}).load(context, {}, {});
      }
      expect(passed).toEqual(contexts);
    } finally {
      base.load = original;
    }
  });

  test("reports progress before success with ordered absolute timings", async () => {
    configureHlsLoader({ parallelFragments: false });
    const source = makeSource(1024);
    globalThis.fetch = async () => new Response(source);
    const order = [];
    const started = performance.now();
    const stats = await new Promise((resolve, reject) => {
      new CustomHlsJsLoader({}).load(mediaContext("https://contract.test/normal.ts"), {}, {
        onProgress(stats, _context, buffer) {
          order.push("progress");
          expect(stats.loaded).toBe(source.byteLength);
          expect(new Uint8Array(buffer)).toEqual(source);
        },
        onSuccess(_response, stats) {
          order.push("success");
          resolve(stats);
        },
        onError: reject,
      });
    });
    expect(order).toEqual(["progress", "success"]);
    expect(stats.loading.start).toBeGreaterThanOrEqual(started);
    expect(stats.loading.first).toBeGreaterThanOrEqual(stats.loading.start);
    expect(stats.loading.end).toBeGreaterThanOrEqual(stats.loading.first);
  });

  test("abort ends the foreground fragment once and prevents late completion", async () => {
    configureHlsLoader({ parallelFragments: false });
    const callbacks = [];
    let resolveFetch;
    let signal;
    globalThis.fetch = async (_url, init) => {
      signal = init.signal;
      return new Promise((resolve) => { resolveFetch = resolve; });
    };
    const loader = new CustomHlsJsLoader({});
    const context = mediaContext("https://contract.test/aborted.ts");
    loader.load(context, {}, {
      onAbort(stats, received) {
        expect(stats.aborted).toBe(true);
        expect(received).toBe(context);
        callbacks.push("abort");
      },
      onProgress: () => callbacks.push("progress"),
      onSuccess: () => callbacks.push("success"),
      onError: () => callbacks.push("error"),
      onTimeout: () => callbacks.push("timeout"),
    });
    loader.abort();
    loader.abort();
    expect(signal.aborted).toBe(true);
    resolveFetch(new Response(makeSource(1024)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(callbacks).toEqual(["abort"]);
  });

  test("falls back to plain GET when the CDN rejects Range", async () => {
    const source = makeSource(1024, 5);
    const ranges = [];
    const { response } = await runLoader("https://contract-cors.test/plain.ts", async (_url, init) => {
      const range = init.headers?.Range ?? null;
      ranges.push(range);
      if (range) throw new TypeError("Failed to fetch");
      return new Response(source);
    });
    expect(ranges).toEqual(["bytes=0-65535", null]);
    expect(new Uint8Array(response.data)).toEqual(source);
  });
});
