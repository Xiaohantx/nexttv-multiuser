/**
 * 客户端流媒体测速。
 *
 * 设计要点（相对旧实现的改动）：
 * 1. 拆成「播放列表」和「分片吞吐」两个阶段，各自独立超时，先用首包延迟出结果，
 *    避免整条链路（master -> variant -> 分片）任何一个环节慢就整体超时、什么都不显示。
 * 2. 吞吐只统计慢启动之后的稳态窗口，首包时间（TTFB）不再混进带宽计算。
 * 3. 请求带 cache: "no-store"，避免浏览器 HTTP 缓存让第二次测速出现虚假高值。
 * 4. 从 master playlist 里挑码率最高的 variant，并解析 BANDWIDTH，便于判断「实测带宽是否够播」。
 */

const DEFAULT_SAMPLE_BYTES = 1024 * 1024;
const SAMPLE_WINDOW_MS = 3000;
const WARMUP_MS = 400;
const MIN_STEADY_SAMPLE_MS = 50;
const PLAYLIST_TIMEOUT_MS = 6000;
const SEGMENT_TIMEOUT_MS = 9000;
const MAX_PLAYLIST_DEPTH = 3;
const SEGMENT_EXT_RE = /\.(ts|m4s|mp4|jpeg|jpg|png|webp)(\?|#|$)/i;

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function resolveStreamUrl(rawLine, baseUrl) {
  try {
    return new URL(rawLine, baseUrl).toString();
  } catch {
    return rawLine;
  }
}

/** 把外部取消信号和一个阶段超时合并成一个 signal。 */
function createStageSignal(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const abort = () => controller.abort();

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener("abort", abort, { once: true });
    }
  }
  const timer = setTimeout(abort, timeoutMs);

  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", abort);
    },
  };
}

/** 从媒体播放列表里取第一个分片地址。 */
function pickSegment(content, baseUrl) {
  const lines = content.split(/\r?\n/);
  let expectSegmentUri = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      expectSegmentUri = true;
      continue;
    }
    if (line.startsWith("#")) continue;

    const resolvedUrl = resolveStreamUrl(line, baseUrl);

    // 嵌套播放列表不是分片，交给 pickVariant 处理
    if (/\.m3u8(\?|#|$)/i.test(resolvedUrl)) continue;

    if (
      expectSegmentUri ||
      SEGMENT_EXT_RE.test(resolvedUrl) ||
      resolvedUrl.includes("/hls/") ||
      resolvedUrl.includes("segment")
    ) {
      return resolvedUrl;
    }
  }

  return null;
}

/** 从 master 播放列表里挑码率最高的 variant。 */
function pickVariant(content, baseUrl) {
  const lines = content.split(/\r?\n/);
  let best = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;

    const bandwidth = Number((line.match(/BANDWIDTH=(\d+)/i) || [])[1] || 0);

    for (let j = i + 1; j < lines.length; j += 1) {
      const candidate = lines[j].trim();
      if (!candidate || candidate.startsWith("#")) continue;

      const variantUrl = resolveStreamUrl(candidate, baseUrl);
      if (!best || bandwidth > best.bandwidth) {
        best = { variantUrl, bandwidth };
      }
      i = j;
      break;
    }
  }

  return best;
}

/**
 * 逐级下钻播放列表，返回首个分片地址与最高码率。
 * 只对选中的那条 variant 发请求，不会把 master 里所有码率都拉一遍。
 */
async function resolvePlaylist(startUrl, parentSignal, deadline) {
  let currentUrl = startUrl;
  let bandwidth = null;
  let playlistUrl = startUrl;
  let content = "";
  let firstByteMs = null;

  for (let depth = 0; depth <= MAX_PLAYLIST_DEPTH; depth += 1) {
    if (parentSignal?.aborted) return null;

    const remaining = Math.max(1, deadline - nowMs());
    const stage = createStageSignal(
      parentSignal,
      Math.min(PLAYLIST_TIMEOUT_MS, remaining),
    );

    const hopStart = nowMs();
    let response;
    let text = "";
    try {
      response = await fetch(currentUrl, {
        method: "GET",
        signal: stage.signal,
        cache: "no-store",
      });

      // 首包时间只取第一跳，后续跳属于播放列表解析成本
      if (firstByteMs === null) {
        firstByteMs = Math.max(1, Math.round(nowMs() - hopStart));
      }

      // 放在 stage 有效期内读取，避免响应头已到手但响应体卡死时没有超时兜底
      if (response.ok) {
        text = await response.text();
      }
    } finally {
      stage.dispose();
    }

    if (!response.ok) {
      return {
        segmentUrl: null,
        bandwidth,
        playlistUrl,
        content,
        status: response.status,
        firstByteMs,
      };
    }

    playlistUrl = response.url || currentUrl;
    content = text;

    const segmentUrl = pickSegment(content, playlistUrl);
    if (segmentUrl) {
      return { segmentUrl, bandwidth, playlistUrl, content, status: response.status, firstByteMs };
    }

    const variant = pickVariant(content, playlistUrl);
    if (!variant) {
      return {
        segmentUrl: null,
        bandwidth,
        playlistUrl,
        content,
        status: response.status,
        firstByteMs,
      };
    }

    bandwidth = Math.max(bandwidth || 0, variant.bandwidth || 0) || bandwidth;
    currentUrl = variant.variantUrl;
  }

  return { segmentUrl: null, bandwidth, playlistUrl, content, status: 200, firstByteMs };
}

/**
 * 读取分片直到达到采样目标，返回稳态吞吐。
 * 前 WARMUP_MS 毫秒（TCP 慢启动）不计入窗口。
 */
async function measureThroughput(response, signal, targetBytes) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const buffer = await response.arrayBuffer();
    return { bytes: buffer.byteLength, steadyMs: 0, speed: null };
  }

  const reader = response.body.getReader();
  const samples = [];
  let firstByteAt = null;
  let total = 0;

  try {
    for (;;) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      const at = nowMs();
      if (firstByteAt === null) firstByteAt = at;
      total += value.byteLength ?? value.length ?? 0;
      samples.push([at, total]);

      const steadyMs = at - firstByteAt - WARMUP_MS;
      if (steadyMs >= SAMPLE_WINDOW_MS || total >= targetBytes) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // 读完后取消属于正常流程，忽略取消失败
    }
  }

  if (firstByteAt === null || samples.length === 0) {
    return { bytes: total, steadyMs: 0, speed: null };
  }

  const last = samples[samples.length - 1];
  const baseline =
    samples.find((sample) => sample[0] - firstByteAt >= WARMUP_MS) || samples[0];

  const steadyMs = last[0] - baseline[0];
  const steadyBytes = last[1] - baseline[1];

  if (steadyMs >= MIN_STEADY_SAMPLE_MS && steadyBytes > 0) {
    return {
      bytes: total,
      steadyMs: Math.round(steadyMs),
      speed: Math.round((steadyBytes / steadyMs) * 1000),
    };
  }

  // 极快的源可能在同一毫秒内读完所有样本，此时按 1ms 计，避免得到 null
  const totalMs = Math.max(last[0] - firstByteAt, 1);
  return {
    bytes: total,
    steadyMs: Math.round(totalMs),
    speed: total > 0 ? Math.round((total / totalMs) * 1000) : null,
  };
}

/** 实测吞吐与视频码率的比值决定分级：低于 1 倍码率基本必然卡顿。 */
function gradeSpeed(speed, bandwidth) {
  if (!speed || !Number.isFinite(speed) || speed <= 0) return "unknown";
  if (bandwidth && bandwidth > 0) {
    const ratio = (speed * 8) / bandwidth;
    if (ratio >= 1.5) return "good";
    if (ratio >= 1.0) return "fair";
    return "poor";
  }
  if (speed >= 1024 * 1024) return "good";
  if (speed >= 300 * 1024) return "fair";
  return "poor";
}

/**
 * 测试一个播放地址。
 *
 * @param {string} url 播放地址（m3u8 或直链）
 * @param {"GET"|"HEAD"} method 请求方法
 * @param {number} timeout 总超时（毫秒）
 * @param {boolean} downloadSpeedTest 是否下载分片做吞吐测试
 * @param {AbortSignal|null} externalSignal 外部取消信号
 * @param {{ onPhase?: (payload: object) => void, sampleBytes?: number }} options
 */
export async function testStreamUrl(
  url,
  method = "GET",
  timeout = 12000,
  downloadSpeedTest = true,
  externalSignal = null,
  options = {},
) {
  const onPhase = typeof options.onPhase === "function" ? options.onPhase : null;
  const sampleBytes = options.sampleBytes || DEFAULT_SAMPLE_BYTES;
  const deadline = nowMs() + timeout;
  const controller = new AbortController();
  const handleExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", handleExternalAbort, { once: true });
    }
  }

  const result = {
    success: false,
    status: null,
    responseTime: null,
    ttfb: null,
    playlistMs: null,
    downloadSpeed: null,
    downloadSize: 0,
    steadyMs: 0,
    segmentTtfb: null,
    bandwidth: null,
    contentType: "",
    isM3u8: false,
    realMediaUrl: null,
    quality: "unknown",
    stage: "playlist",
    content: null,
    error: null,
  };

  try {
    // ---- 阶段 1：播放列表首包 ----
    const playlistStart = nowMs();
    let playlist;
    try {
      playlist = await resolvePlaylist(url, controller.signal, deadline);
    } catch (error) {
      if (controller.signal.aborted) throw error;
      result.error = error.message;
      return result;
    }

    if (!playlist) {
      result.error = "aborted";
      return result;
    }

    const playlistTtfb = Math.max(1, Math.round(nowMs() - playlistStart));

    result.status = playlist.status;
    result.ttfb = playlist.firstByteMs || playlistTtfb;
    result.responseTime = result.ttfb;
    result.playlistMs = playlistTtfb;
    result.success = playlist.status >= 200 && playlist.status < 400;
    result.realMediaUrl = playlist.segmentUrl;
    result.bandwidth = playlist.bandwidth || null;
    result.isM3u8 =
      url.toLowerCase().includes(".m3u8") || Boolean(playlist.segmentUrl);
    result.content = playlist.content
      ? playlist.content.substring(0, 200) + (playlist.content.length > 200 ? "..." : "")
      : null;
    result.stage = "playlist";

    onPhase?.({
      stage: "playlist",
      success: result.success,
      status: result.status,
      ttfb: result.ttfb,
      bandwidth: result.bandwidth,
    });

    if (method !== "GET" || !downloadSpeedTest || !playlist.segmentUrl) {
      result.quality = gradeSpeed(null, result.bandwidth);
      result.stage = "done";
      return result;
    }

    // ---- 阶段 2：分片吞吐 ----
    result.stage = "segment";
    const segmentDeadline = Math.min(deadline, nowMs() + SEGMENT_TIMEOUT_MS);
    const remaining = Math.max(1, segmentDeadline - nowMs());
    const stage = createStageSignal(controller.signal, remaining);

    try {
      const segmentStart = nowMs();
      const segmentResponse = await fetch(playlist.segmentUrl, {
        method: "GET",
        signal: stage.signal,
        cache: "no-store",
      });
      result.segmentTtfb = Math.max(1, Math.round(nowMs() - segmentStart));
      result.contentType = segmentResponse.headers.get("content-type") || "";

      if (segmentResponse.ok) {
        const measured = await measureThroughput(
          segmentResponse,
          stage.signal,
          sampleBytes,
        );
        result.downloadSize = measured.bytes;
        result.steadyMs = measured.steadyMs;
        result.downloadSpeed = measured.speed;
        result.quality = gradeSpeed(measured.speed, result.bandwidth);
      }
    } catch (error) {
      if (!controller.signal.aborted && !stage.signal.aborted) {
        result.error = error.message;
      }
    } finally {
      stage.dispose();
    }

    result.stage = "done";
    onPhase?.({
      stage: "done",
      success: result.success,
      status: result.status,
      ttfb: result.ttfb,
      segmentTtfb: result.segmentTtfb,
      downloadSpeed: result.downloadSpeed,
      bandwidth: result.bandwidth,
      quality: result.quality,
    });

    return result;
  } catch (error) {
    return {
      ...result,
      success: false,
      error: error.message,
      stage: controller.signal.aborted ? "aborted" : result.stage,
    };
  } finally {
    controller.abort();
    externalSignal?.removeEventListener("abort", handleExternalAbort);
  }
}
