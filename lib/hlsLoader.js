// 自定义 HLS 加载器：广告过滤 + 多分片并发预取 + 内存 LRU 缓存 + 分片 Range 并发。
// 单独成文件，避免 lib/util 的轻量工具函数把 hls.js 带进非播放页面的包里。
import Hls, { LoaderContextType, PlaylistLevelType } from "hls.js";
import { filterAdsFromM3U8 } from "@/lib/util";

const PROBE_BYTES = 64 * 1024;
const MIN_PARALLEL_BYTES = 256 * 1024;
const MAX_PARALLEL_BYTES = 8 * 1024 * 1024;
const DEFAULT_PARTS = 3;
const MIN_GAIN = 1.25;
const COOLDOWN_MS = 10 * 60 * 1000;

const DEFAULT_PREFETCH_COUNT = 4;
const DEFAULT_PREFETCH_CONCURRENCY = 3;
const DEFAULT_MAX_CACHE_BYTES = 48 * 1024 * 1024;
const MAX_SINGLE_CACHE_BYTES = 16 * 1024 * 1024;

let loaderOptions = {
  filterAds: true,
  parallelFragments: true,
  parts: DEFAULT_PARTS,
  fragmentTimeoutMs: 20000,
  prefetchFragments: true,
  prefetchCount: DEFAULT_PREFETCH_COUNT,
  prefetchConcurrency: DEFAULT_PREFETCH_CONCURRENCY,
  maxCacheBytes: DEFAULT_MAX_CACHE_BYTES,
};

/**
 * 播放前调用，决定这一路流是否启用广告过滤 / 多分片并发预取 / 分片 Range 并发。
 */
export function configureHlsLoader(options = {}) {
  loaderOptions = { ...loaderOptions, ...options };

  // 调试开关：控制台执行
  //   localStorage.setItem("nexttv:parallel-frag", "off")
  //   localStorage.setItem("nexttv:prefetch-frag", "off")
  // 然后刷新页面即可单独关闭对比效果。
  if (typeof window !== "undefined") {
    try {
      const storage = window.localStorage;
      const parallelFlag = storage.getItem("nexttv:parallel-frag");
      if (parallelFlag === "off") loaderOptions.parallelFragments = false;
      if (parallelFlag === "on") loaderOptions.parallelFragments = true;

      const prefetchFlag = storage.getItem("nexttv:prefetch-frag");
      if (prefetchFlag === "off") loaderOptions.prefetchFragments = false;
      if (prefetchFlag === "on") loaderOptions.prefetchFragments = true;
    } catch {
      // 浏览器禁用 localStorage 时继续使用默认配置
    }
  }
}

function now() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function resolveUrl(rawLine, baseUrl) {
  try {
    return new URL(rawLine, baseUrl).toString();
  } catch {
    return rawLine;
  }
}

/**
 * 从媒体播放列表（含 #EXTINF）提取有序的分片绝对 URL 列表。
 * 若播放列表使用 #EXT-X-BYTERANGE（同 URL 不同字节段），返回空数组跳过 URL 级预取。
 */
export function extractSegmentUrls(m3u8Content, baseUrl) {
  if (!m3u8Content || typeof m3u8Content !== "string") return [];
  if (m3u8Content.includes("#EXT-X-BYTERANGE")) return [];

  const lines = m3u8Content.split(/\r?\n/);
  const urls = [];
  let expectUri = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      expectUri = true;
      continue;
    }
    if (line.startsWith("#")) continue;

    if (expectUri) {
      expectUri = false;
      const resolved = resolveUrl(line, baseUrl);
      if (!/\.m3u8(\?|#|$)/i.test(resolved)) {
        urls.push(resolved);
      }
    }
  }

  return urls;
}

// ---- 多分片并发预取 + 内存 LRU 缓存 ----

let playlistSegments = [];
let segmentIndexMap = new Map();
const segmentCache = new Map(); // url -> { buffer, bytes, timing }
let cacheBytes = 0;
const inflightPrefetches = new Map(); // url -> { promise, controller }
const pendingQueue = []; // 待预取 URL 队列

function setCacheEntry(url, buffer, timing) {
  const bytes = buffer?.byteLength || 0;
  const maxBytes = loaderOptions.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES;
  if (!bytes || bytes > MAX_SINGLE_CACHE_BYTES || bytes > maxBytes) return;

  if (segmentCache.has(url)) {
    const existing = segmentCache.get(url);
    cacheBytes -= existing.bytes;
    segmentCache.delete(url);
  }

  while (cacheBytes + bytes > maxBytes && segmentCache.size > 0) {
    const oldestKey = segmentCache.keys().next().value;
    const oldest = segmentCache.get(oldestKey);
    segmentCache.delete(oldestKey);
    cacheBytes -= oldest.bytes;
  }

  segmentCache.set(url, { buffer, bytes, timing });
  cacheBytes += bytes;
}

function getCacheEntry(url) {
  const entry = segmentCache.get(url);
  if (!entry) return null;
  // 命中时刷新 LRU 顺序
  segmentCache.delete(url);
  segmentCache.set(url, entry);
  // 返回副本，防止 hls.js Worker 转移 ArrayBuffer 所有权后导致缓存被 detach
  return { buffer: entry.buffer.slice(0), timing: entry.timing };
}

function registerPlaylistSegments(urls) {
  if (!Array.isArray(urls) || urls.length === 0) return;
  playlistSegments = urls;
  segmentIndexMap = new Map();
  for (let i = 0; i < urls.length; i += 1) {
    if (!segmentIndexMap.has(urls[i])) {
      segmentIndexMap.set(urls[i], i);
    }
  }
}

function abortPrefetchesOutside(keepUrls) {
  for (const [url, task] of inflightPrefetches.entries()) {
    if (!keepUrls.has(url)) {
      task.controller.abort();
      inflightPrefetches.delete(url);
    }
  }
  for (let i = pendingQueue.length - 1; i >= 0; i -= 1) {
    if (!keepUrls.has(pendingQueue[i])) {
      pendingQueue.splice(i, 1);
    }
  }
}

function pumpPrefetchQueue() {
  if (!loaderOptions.prefetchFragments) return;
  const concurrency = Math.max(
    1,
    Math.min(loaderOptions.prefetchConcurrency || DEFAULT_PREFETCH_CONCURRENCY, 6),
  );

  while (inflightPrefetches.size < concurrency && pendingQueue.length > 0) {
    const url = pendingQueue.shift();
    if (!url || segmentCache.has(url) || inflightPrefetches.has(url)) {
      continue;
    }
    startPrefetch(url);
  }
}

async function readLimitedBuffer(response, maxBytes) {
  const lengthHeader = response.headers.get("content-length");
  const contentLength = lengthHeader ? Number(lengthHeader) : NaN;
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const buffer = await response.arrayBuffer();
    return buffer.byteLength <= maxBytes ? buffer : null;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // reader.cancel() 之后释放锁可能由运行环境处理
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

function startPrefetch(url) {
  const controller = new AbortController();
  const timeout = loaderOptions.fragmentTimeoutMs || 20000;
  const sig = timeoutSignal(controller.signal, timeout);

  const promise = (async () => {
    try {
      const start = now();
      const response = await fetch(url, { signal: sig.signal });
      const first = now();
      if (!response.ok || response.status === 206) return null;
      const buffer = await readLimitedBuffer(response, MAX_SINGLE_CACHE_BYTES);
      if (!buffer || sig.signal.aborted) return null;
      const timing = { first: first - start, elapsed: Math.max(now() - start, 1) };
      setCacheEntry(url, buffer, timing);
      return { buffer, timing };
    } catch {
      return null;
    } finally {
      sig.cleanup();
      if (inflightPrefetches.get(url)?.controller === controller) {
        inflightPrefetches.delete(url);
      }
      pumpPrefetchQueue();
    }
  })();

  inflightPrefetches.set(url, { promise, controller });
}

function scheduleLookahead(currentUrl) {
  if (!loaderOptions.prefetchFragments) return;
  const count = Math.max(0, Math.min(loaderOptions.prefetchCount || 0, 12));
  if (count === 0) return;

  const idx = segmentIndexMap.get(currentUrl);
  if (idx === undefined) return;

  const windowUrls = new Set([currentUrl]);
  const toEnqueue = [];

  for (let offset = 1; offset <= count; offset += 1) {
    const nextUrl = playlistSegments[idx + offset];
    if (!nextUrl) break;
    windowUrls.add(nextUrl);
    if (
      !segmentCache.has(nextUrl) &&
      !inflightPrefetches.has(nextUrl) &&
      !pendingQueue.includes(nextUrl)
    ) {
      toEnqueue.push(nextUrl);
    }
  }

  // 用户拖动进度条后，立刻取消不再位于新窗口内的旧预取，释放连接槽位
  abortPrefetchesOutside(windowUrls);

  for (const url of toEnqueue) {
    pendingQueue.push(url);
  }
  pumpPrefetchQueue();
}

/** 切集、换源或销毁播放器时调用，取消所有后台预取并释放缓存内存。 */
export function resetHlsPrefetch() {
  for (const task of inflightPrefetches.values()) {
    task.controller.abort();
  }
  inflightPrefetches.clear();
  pendingQueue.length = 0;
  segmentCache.clear();
  cacheBytes = 0;
  playlistSegments = [];
  segmentIndexMap = new Map();
}

// 每个源单独记忆 Range 并发是否有效，避免在"并发反而更慢"的源上反复试错
const hostState = new Map();

function getHostState(host) {
  if (!hostState.has(host)) {
    hostState.set(host, {
      losses: 0,
      cooldownUntil: 0,
      rangeUnsupported: false,
    });
  }
  return hostState.get(host);
}

function mergeChunks(chunks, total) {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset + chunk.byteLength > total) {
      merged.set(chunk.subarray(0, total - offset), offset);
      offset = total;
      break;
    }
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { buffer: merged.buffer, bytes: offset };
}

function reportNetworkError(callbacks, context, stats, url, code, text) {
  callbacks.onError({ code, text, url }, context, null, stats);
}

function canOptimizeFragment(context) {
  // hls.js must manage byte ranges, init segments and low latency parts.
  // A URL-only cache cannot distinguish multiple byte ranges of one resource.
  return (
    context.type === LoaderContextType.MEDIA_FRAGMENT &&
    context.responseType === "arraybuffer" &&
    !context.rangeEnd &&
    !context.rangeStart &&
    !context.part &&
    !context.resetIV &&
    context.frag?.sn !== "initSegment" &&
    (!context.frag || context.frag.type === PlaylistLevelType.MAIN) &&
    Object.keys(context.headers || {}).length === 0
  );
}

function parseContentRange(value) {
  const match = String(value || "").match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
  if (!match) return null;
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: Number(match[3]),
  };
}

function rangeUnsupportedError() {
  const error = new Error("range-not-supported");
  error.rangeUnsupported = true;
  return error;
}

/**
 * 把外部取消信号（切集、seek）与本次请求的超时合并成一个信号。
 * 超时错误的名字是 "TimeoutError"，用于与用户主动取消区分。
 */
function timeoutSignal(outerSignal, ms) {
  if (typeof AbortSignal.any === "function") {
    return {
      signal: AbortSignal.any([outerSignal, AbortSignal.timeout(ms)]),
      cleanup() {},
    };
  }
  const controller = new AbortController();
  const onOuter = () => controller.abort();
  if (outerSignal.aborted) onOuter();
  else outerSignal.addEventListener("abort", onOuter, { once: true });
  const timer = setTimeout(() => {
    try {
      controller.abort(new DOMException("Timed out", "TimeoutError"));
    } catch {
      controller.abort();
    }
  }, ms);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      outerSignal.removeEventListener("abort", onOuter);
    },
  };
}

function resetStats(stats) {
  stats.aborted = false;
  stats.loaded = 0;
  stats.total = 0;
  stats.chunkCount = 0;
  stats.bwEstimate = 0;
  stats.loading.start = now();
  stats.loading.first = 0;
  stats.loading.end = 0;
}

function awaitWithAbort(promise, signal) {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export class CustomHlsJsLoader extends Hls.DefaultConfig.loader {
  constructor(config) {
    super(config);
    this.fragmentRequest = null;
  }

  destroy() {
    const request = this.fragmentRequest;
    this.fragmentRequest = null;
    request?.controller.abort();
    super.destroy();
  }

  abort() {
    const request = this.fragmentRequest;
    if (!request) {
      super.abort();
      return;
    }

    this.fragmentRequest = null;
    this.stats.aborted = true;
    request.controller.abort();
    request.callbacks.onAbort?.(this.stats, request.context, null);
  }

  load(context, config, callbacks) {
    const isPlaylist =
      context.type === LoaderContextType.MANIFEST ||
      context.type === LoaderContextType.LEVEL;

    if (isPlaylist && (loaderOptions.filterAds || loaderOptions.prefetchFragments)) {
      const onSuccess = callbacks.onSuccess;
      callbacks = {
        ...callbacks,
        onSuccess(response, stats, ctx, networkDetails) {
          if (response && typeof response.data === "string") {
            if (loaderOptions.filterAds) {
              response.data = filterAdsFromM3U8(response.data);
            }
            if (loaderOptions.prefetchFragments) {
              const segments = extractSegmentUrls(
                response.data,
                response.url || ctx?.url || context.url,
              );
              if (segments.length > 0) {
                registerPlaylistSegments(segments);
              }
            }
          }
          return onSuccess(response, stats, ctx, networkDetails);
        },
      };
    }

    if (
      !canOptimizeFragment(context) ||
      (!loaderOptions.parallelFragments && !loaderOptions.prefetchFragments)
    ) {
      return super.load(context, config, callbacks);
    }

    const controller = new AbortController();
    const request = { controller, context, callbacks };
    this.fragmentRequest = request;
    this.context = context;
    resetStats(this.stats);

    const complete = (callback) => (...args) => {
      if (this.fragmentRequest !== request) return;
      this.fragmentRequest = null;
      callback?.(...args);
    };
    const fragmentCallbacks = {
      ...callbacks,
      onSuccess: complete(callbacks.onSuccess),
      onError: complete(callbacks.onError),
      onTimeout: complete(callbacks.onTimeout),
    };
    void this.loadFragment(context, fragmentCallbacks, controller).then((handled) => {
      if (handled || this.fragmentRequest !== request) return;
      this.fragmentRequest = null;
      super.load(context, config, callbacks);
    });
  }

  /** 返回 false 时使用 hls.js 的原生加载器。 */
  async loadFragment(context, callbacks, controller) {
    const url = context.url;
    const stats = this.stats;
    const state = getHostState(hostOf(url));

    // 收到当前分片请求时，立刻触发后续分片的并发预取流水线
    scheduleLookahead(url);

    try {
      // 1. 优先命中内存 LRU 缓存（0ms 返回）
      if (loaderOptions.prefetchFragments) {
        const cached = getCacheEntry(url);
        if (cached) {
          this.finish(stats, callbacks, context, url, cached.buffer, cached.timing);
          return true;
        }

        // 2. 命中正在预取中的任务：直接复用 Promise，不重复发请求
        const inflight = inflightPrefetches.get(url);
        if (inflight) {
          const result = await awaitWithAbort(inflight.promise, controller.signal);
          if (controller.signal.aborted) return true;
          if (result) {
            this.finish(stats, callbacks, context, url, result.buffer.slice(0), result.timing);
            return true;
          }
        }
      }

      // 3. 缓存未命中（如首片或刚 seek）：若允许则走 Range 并发，否则单请求
      const parallelAllowed =
        loaderOptions.parallelFragments &&
        loaderOptions.parts > 1 &&
        !state.rangeUnsupported &&
        state.cooldownUntil < Date.now();

      if (parallelAllowed) {
        const handled = await this.fetchParallel(
          url,
          context,
          callbacks,
          controller,
          stats,
          state,
        );
        if (handled) return true;
      }
      return await this.fetchSingle(url, context, callbacks, controller, stats);
    } catch (error) {
      // 主动取消（切集、seek）不算失败，也不再回退
      if (controller.signal.aborted) return true;
      if (error && error.name === "AbortError") return true;

      if (error?.name === "TimeoutError") {
        callbacks.onTimeout(stats, context, null);
        return true;
      }
      if (error?.rangeUnsupported) {
        state.rangeUnsupported = true;
        return false;
      }

      reportNetworkError(
        callbacks,
        context,
        stats,
        url,
        0,
        String((error && error.message) || error),
      );
      return true;
    }
  }

  finish(stats, callbacks, context, url, data, timing) {
    const end = now();
    if (timing) {
      // Preserve actual transfer time for hls.js's bandwidth estimator.
      stats.loading.start = Math.max(0, end - timing.elapsed);
      stats.loading.first = Math.min(end, stats.loading.start + timing.first);
    }
    stats.loading.first ||= end;
    stats.loading.end = Math.max(end, stats.loading.first);
    stats.loaded = stats.total = data.byteLength;
    stats.bwEstimate =
      (stats.loaded * 8000) / Math.max(1, stats.loading.end - stats.loading.first);

    if (!timing && loaderOptions.prefetchFragments) {
      setCacheEntry(context.url, data.slice(0), {
        first: stats.loading.first - stats.loading.start,
        elapsed: Math.max(1, stats.loading.end - stats.loading.start),
      });
    }
    callbacks.onProgress?.(stats, context, data, null);
    if (!stats.aborted) callbacks.onSuccess({ url, data, code: 200 }, stats, context, null);
  }

  async fetchSingle(url, context, callbacks, controller, stats) {
    const timeout = loaderOptions.fragmentTimeoutMs || 20000;
    const sig = timeoutSignal(controller.signal, timeout);
    let response;
    let buffer;
    try {
      response = await fetch(url, { signal: sig.signal });
      if (response.status === 206) return false;
      if (!response.ok) {
        reportNetworkError(
          callbacks,
          context,
          stats,
          url,
          response.status,
          "HTTP " + response.status,
        );
        return true;
      }

      stats.loading.first = now();
      // 保持超时信号直到响应体读取完成，避免 body 卡住后永久挂起。
      buffer = await response.arrayBuffer();
      if (sig.signal.aborted) throw sig.signal.reason;
    } finally {
      sig.cleanup();
    }

    this.finish(stats, callbacks, context, response.url || url, buffer);
    return true;
  }

  async fetchParallel(url, context, callbacks, controller, stats, state) {
    const startedAt = now();
    const parallelTimeout = loaderOptions.fragmentTimeoutMs || 20000;

    let probeResponse;
    let probeBuffer;
    try {
      const sig = timeoutSignal(controller.signal, Math.min(parallelTimeout, 2000));
      try {
        probeResponse = await fetch(url, {
          headers: { Range: "bytes=0-" + (PROBE_BYTES - 1) },
          signal: sig.signal,
        });
        if (probeResponse.ok) {
          stats.loading.first = now();
          // 超时保护必须覆盖响应体读取，而不只是响应头。
          probeBuffer = new Uint8Array(await probeResponse.arrayBuffer());
          if (sig.signal.aborted) throw sig.signal.reason;
        }
      } finally {
        sig.cleanup();
      }
    } catch (error) {
      if (controller.signal.aborted) return true;
      // 慢源不再反复试 Range，当前分片立即退回普通下载。
      if (error?.name === "TimeoutError" || error instanceof TypeError) {
        state.cooldownUntil = Date.now() + COOLDOWN_MS;
        return false;
      }
      throw error;
    }

    if (!probeResponse.ok) {
      state.cooldownUntil = Date.now() + COOLDOWN_MS;
      return false;
    }

    // 服务端不支持 Range：这次响应就是完整分片，直接消费，不额外发请求
    if (probeResponse.status !== 206) {
      const buffer = probeBuffer.buffer;
      this.finish(stats, callbacks, context, probeResponse.url || url, buffer);
      return true;
    }

    const parsedProbeRange = parseContentRange(
      probeResponse.headers.get("content-range"),
    );
    if (
      !parsedProbeRange ||
      parsedProbeRange.start !== 0 ||
      parsedProbeRange.end < parsedProbeRange.start ||
      parsedProbeRange.end >= parsedProbeRange.total ||
      probeBuffer.byteLength !== parsedProbeRange.end - parsedProbeRange.start + 1
    ) {
      // 跨域响应未暴露 Content-Range 或格式不符时，避免每个分片都重复探测。
      state.rangeUnsupported = true;
      return false;
    }

    const total = parsedProbeRange.total;
    if (probeBuffer.byteLength >= total) {
      const buffer = probeBuffer.buffer;
      this.finish(stats, callbacks, context, probeResponse.url || url, buffer);
      return true;
    }

    if (total < MIN_PARALLEL_BYTES || total > MAX_PARALLEL_BYTES) {
      // 这些大小不适合 Range 并发，同一源后续改用单请求。
      state.rangeUnsupported = true;
      return false;
    }
    const parts = Math.max(2, Math.min(loaderOptions.parts, 6));
    const remainder = total - probeBuffer.byteLength;
    const chunkSize = Math.ceil(remainder / (parts - 1));

    const ranges = [];
    for (let i = 0; i < parts - 1; i += 1) {
      const start = probeBuffer.byteLength + i * chunkSize;
      const end = Math.min(start + chunkSize - 1, total - 1);
      if (start > end) break;
      ranges.push({ start, end });
    }

    // 子请求用独立批次信号：任一子请求失败/超时就整体放弃，
    // 避免其他连接继续空跑；用户切换视频也会整体取消。
    const batch = new AbortController();
    const stopBatch = () => batch.abort();
    if (controller.signal.aborted) stopBatch();
    else controller.signal.addEventListener("abort", stopBatch, { once: true });

    let pieces;
    try {
      pieces = await Promise.all(
        ranges.map(async ({ start, end }) => {
          const segmentStart = now();
          const sig = timeoutSignal(batch.signal, Math.min(parallelTimeout, 5000));
          try {
            const response = await fetch(url, {
              headers: { Range: "bytes=" + start + "-" + end },
              signal: sig.signal,
            });
            if (response.status !== 206) {
              throw rangeUnsupportedError();
            }

            const contentRange = parseContentRange(
              response.headers.get("content-range"),
            );
            if (
              !contentRange ||
              contentRange.start !== start ||
              contentRange.end !== end ||
              contentRange.total !== total
            ) {
              throw rangeUnsupportedError();
            }

            // 子请求超时覆盖响应体读取，避免挂起后无限等待。
            const buffer = new Uint8Array(await response.arrayBuffer());
            if (sig.signal.aborted) throw sig.signal.reason;
            if (buffer.byteLength !== end - start + 1) {
              throw rangeUnsupportedError();
            }
            return {
              buffer,
              bytes: buffer.byteLength,
              elapsed: Math.max(now() - segmentStart, 1),
            };
          } finally {
            sig.cleanup();
          }
        }),
      );
    } catch (error) {
      stopBatch();
      if (controller.signal.aborted) return true;
      // 并发子请求超时：别让播放卡死在这个分片上，退回单请求并暂缓 Range 探测。
      if (error?.name === "TimeoutError" || error instanceof TypeError) {
        state.cooldownUntil = Date.now() + COOLDOWN_MS;
        return false;
      }
      throw error;
    } finally {
      controller.signal.removeEventListener("abort", stopBatch);
    }

    const merged = mergeChunks(
      [probeBuffer, ...pieces.map((piece) => piece.buffer)],
      total,
    );

    if (merged.bytes !== total) {
      // 数据不完整时宁可不缓存这次结果，交给原生重新拉一遍
      return false;
    }

    // 自适应：总吞吐 ÷ 单连接吞吐 ≈ 实际并发收益
    const elapsedAll = Math.max(now() - startedAt, 1);
    const aggregateBps = (total / elapsedAll) * 1000;
    const perConnectionBps =
      pieces.reduce((sum, piece) => sum + (piece.bytes / piece.elapsed) * 1000, 0) /
      Math.max(pieces.length, 1);
    const gain = perConnectionBps > 0 ? aggregateBps / perConnectionBps : 1;

    if (gain < MIN_GAIN) {
      state.losses += 1;
      if (state.losses >= 2) {
        state.cooldownUntil = Date.now() + COOLDOWN_MS;
        state.losses = 0;
      }
    } else if (gain >= 1.6) {
      state.losses = 0;
    }

    this.finish(stats, callbacks, context, url, merged.buffer);
    return true;
  }
}
