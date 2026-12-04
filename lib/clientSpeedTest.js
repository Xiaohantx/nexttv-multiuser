const MAX_SAMPLE_BYTES = 256 * 1024;
const MAX_SAMPLE_MS = 2500;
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

async function parseM3u8ForSegment(m3u8Url, m3u8Content, signal, depth = 0) {
  if (depth > 2 || !m3u8Content) return null;

  const lines = m3u8Content.split(/\r?\n/);
  let isStreamInfoFound = false;
  let expectSegmentUri = false;

  for (let i = 0; i < lines.length; i++) {
    if (signal?.aborted) return null;
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      isStreamInfoFound = true;
      continue;
    }

    if (line.startsWith("#EXTINF:")) {
      expectSegmentUri = true;
      continue;
    }

    if (line.startsWith("#")) {
      continue;
    }

    const resolvedUrl = resolveStreamUrl(line, m3u8Url);

    if (isStreamInfoFound || /\.m3u8(\?|#|$)/i.test(resolvedUrl)) {
      isStreamInfoFound = false;
      expectSegmentUri = false;
      try {
        const nestedResponse = await fetch(resolvedUrl, {
          method: "GET",
          signal,
        });
        if (nestedResponse.ok) {
          const nestedBaseUrl = nestedResponse.url || resolvedUrl;
          const nestedContent = await nestedResponse.text();
          const nestedSegment = await parseM3u8ForSegment(
            nestedBaseUrl,
            nestedContent,
            signal,
            depth + 1,
          );
          if (nestedSegment) return nestedSegment;
        }
      } catch (err) {
        if (signal?.aborted) return null;
        console.error(`Client nested M3U8 parse failed: ${err.message}`);
      }
      continue;
    }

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

async function measureResponseSample(response, startTimeMs, signal) {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    let totalBytes = 0;
    try {
      while (true) {
        if (signal?.aborted) break;
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength ?? value.length ?? 0;
        }
        if (
          totalBytes >= MAX_SAMPLE_BYTES ||
          nowMs() - startTimeMs >= MAX_SAMPLE_MS
        ) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // reader may already be released or cancelled
      }
    }
    return totalBytes;
  }

  if (typeof response.arrayBuffer === "function") {
    const buffer = await response.arrayBuffer();
    return buffer.byteLength;
  }

  const blob = await response.blob();
  return blob.size;
}

/**
 * Client-side version of testStreamUrl
 * Adapted from lib/speedTest.js for browser usage
 */
export async function testStreamUrl(
  url,
  method = "GET",
  timeout = 12000,
  downloadSpeedTest = true,
  externalSignal = null,
) {
  const controller = new AbortController();
  const handleExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", handleExternalAbort, { once: true });
    }
  }
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const startTime = nowMs();

    const response = await fetch(url, {
      method,
      signal: controller.signal,
    });

    const responseTime = Math.max(1, Math.round(nowMs() - startTime));
    const finalPlaylistUrl = response.url || url;
    let downloadSpeed = null;
    let downloadSize = 0;
    const contentType = response.headers.get("content-type") || "";
    let isM3u8 =
      url.toLowerCase().includes(".m3u8") ||
      contentType.toLowerCase().includes("mpegurl");
    let content = null;
    let realMediaUrl = null;

    if (method === "GET" && response.ok && downloadSpeedTest) {
      try {
        const downloadStartTime = nowMs();
        content = await response.text();
        downloadSize = new Blob([content]).size;

        if (!isM3u8 && content.includes("#EXTM3U")) {
          isM3u8 = true;
        }

        if (isM3u8 && content.includes("#EXTM3U")) {
          realMediaUrl = await parseM3u8ForSegment(
            finalPlaylistUrl,
            content,
            controller.signal,
          );

          if (realMediaUrl && !controller.signal.aborted) {
            try {
              const segmentStartTime = nowMs();
              const segmentResponse = await fetch(realMediaUrl, {
                method: "GET",
                signal: controller.signal,
              });

              if (segmentResponse.ok) {
                const segmentSize = await measureResponseSample(
                  segmentResponse,
                  segmentStartTime,
                  controller.signal,
                );
                const segmentElapsedMs = Math.max(nowMs() - segmentStartTime, 1);

                if (segmentSize > 0) {
                  const computedSpeed = Math.round(
                    (segmentSize / segmentElapsedMs) * 1000,
                  );
                  if (computedSpeed > 0) {
                    downloadSpeed = computedSpeed;
                    downloadSize = segmentSize;
                  }
                }
              }
            } catch (segmentError) {
              if (!controller.signal.aborted) {
                console.error(
                  `Client media download failed: ${segmentError.message}`,
                );
              }
            }
          }
        } else if (downloadSize > 0) {
          const downloadElapsedMs = Math.max(nowMs() - downloadStartTime, 1);
          const computedSpeed = Math.round(
            (downloadSize / downloadElapsedMs) * 1000,
          );
          if (computedSpeed > 0) {
            downloadSpeed = computedSpeed;
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.error("Client speed test failed:", err);
        }
      }
    }

    return {
      success: response.ok,
      responseTime,
      status: response.status,
      downloadSpeed: downloadSpeed && downloadSpeed > 0 ? downloadSpeed : null,
      downloadSize,
      contentType,
      isM3u8,
      realMediaUrl,
      content: content
        ? content.substring(0, 200) + (content.length > 200 ? "..." : "")
        : null,
      error: null,
    };
  } catch (error) {
    return {
      success: false,
      error: error.message,
      responseTime: null,
      downloadSpeed: null,
    };
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", handleExternalAbort);
  }
}
