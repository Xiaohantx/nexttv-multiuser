import { afterEach, describe, expect, test } from "bun:test";
import { testStreamUrl } from "./clientSpeedTest";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function createResponseWithUrl(body, { url, status = 200, contentType = "application/vnd.apple.mpegurl" } = {}) {
  const response = new Response(body, {
    status,
    headers: { "Content-Type": contentType },
  });
  if (url) {
    Object.defineProperty(response, "url", { value: url, configurable: true });
  }
  return response;
}

describe("clientSpeedTest testStreamUrl", () => {
  test("resolves redirected master & variant M3U8 URLs against response.url", async () => {
    const requestedUrls = [];
    const segmentBytes = new Uint8Array(64 * 1024);

    globalThis.fetch = async (url) => {
      requestedUrls.push(String(url));
      if (String(url) === "https://origin.test/play/master.m3u8") {
        return createResponseWithUrl(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv1/index.m3u8\n",
          { url: "https://cdn.edge.test/hls/master.m3u8" },
        );
      }
      if (String(url) === "https://cdn.edge.test/hls/v1/index.m3u8") {
        return createResponseWithUrl(
          "#EXTM3U\n#EXTINF:6.0,\nseg_0001.bin\n",
          { url: "https://node2.edge.test/stream/v1/index.m3u8" },
        );
      }
      if (String(url) === "https://node2.edge.test/stream/v1/seg_0001.bin") {
        return createResponseWithUrl(segmentBytes, {
          url: String(url),
          contentType: "video/mp2t",
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await testStreamUrl("https://origin.test/play/master.m3u8", "GET", 5000, true);

    expect(result.success).toBe(true);
    expect(result.isM3u8).toBe(true);
    expect(result.realMediaUrl).toBe("https://node2.edge.test/stream/v1/seg_0001.bin");
    expect(result.downloadSize).toBe(64 * 1024);
    expect(result.downloadSpeed).toBeGreaterThan(0);
    expect(requestedUrls).toEqual([
      "https://origin.test/play/master.m3u8",
      "https://cdn.edge.test/hls/v1/index.m3u8",
      "https://node2.edge.test/stream/v1/seg_0001.bin",
    ]);
  });

  test("handles disguised non-.ts and extensionless HLS segment URIs after #EXTINF", async () => {
    const requestedUrls = [];
    const segmentBytes = new Uint8Array(32 * 1024);

    globalThis.fetch = async (url) => {
      requestedUrls.push(String(url));
      if (String(url) === "https://cdn.test/index.m3u8") {
        return createResponseWithUrl(
          "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4.0,\nchunk/abc123def\n#EXTINF:4.0,\nchunk/frame.png\n",
          { url: "https://cdn.test/index.m3u8" },
        );
      }
      if (String(url) === "https://cdn.test/chunk/abc123def") {
        return createResponseWithUrl(segmentBytes, {
          url: String(url),
          contentType: "image/png",
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await testStreamUrl("https://cdn.test/index.m3u8", "GET", 5000, true);

    expect(result.success).toBe(true);
    expect(result.realMediaUrl).toBe("https://cdn.test/chunk/abc123def");
    expect(result.downloadSpeed).toBeGreaterThan(0);
    expect(requestedUrls).toEqual([
      "https://cdn.test/index.m3u8",
      "https://cdn.test/chunk/abc123def",
    ]);
  });

  test("stops reading large segments cleanly after reaching the sample cap", async () => {
    let chunksPulled = 0;
    let cancelled = false;

    globalThis.fetch = async (url) => {
      if (String(url).endsWith(".m3u8")) {
        return createResponseWithUrl("#EXTM3U\n#EXTINF:10,\nhuge.ts\n", { url: String(url) });
      }
      const stream = new ReadableStream({
        pull(controller) {
          chunksPulled += 1;
          controller.enqueue(new Uint8Array(64 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "video/mp2t" } });
    };

    const result = await testStreamUrl("https://cdn.test/huge.m3u8", "GET", 5000, true);

    expect(result.success).toBe(true);
    expect(result.downloadSize).toBe(1024 * 1024);
    expect(result.downloadSpeed).toBeGreaterThan(0);
    expect(chunksPulled).toBeLessThanOrEqual(17);
    expect(cancelled).toBe(true);
  });

  test("aborts immediately when external AbortSignal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    globalThis.fetch = (_url, options) =>
      new Promise((_resolve, reject) => {
        if (options?.signal?.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
        }
      });

    const result = await testStreamUrl(
      "https://cdn.test/abort.m3u8",
      "GET",
      5000,
      true,
      controller.signal,
    );

    expect(result.success).toBe(false);
    expect(result.downloadSpeed).toBeNull();
  });
});
