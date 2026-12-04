import React, { useState, useEffect, useCallback } from "react";
import { getVideoDetail } from "@/lib/cmsApi";
import { testStreamUrl } from "@/lib/clientSpeedTest";
import { MaterialSymbolsRefreshRounded } from "@/components/icons";

// Global cache to store speed test results by key (videoId + sourceKey)
// Value format: { data: result, timestamp: number }
const resultCache = new Map();
const CACHE_DURATION = 60 * 1000; // 1 minute

const MAX_CONCURRENT_TESTS = 3;
let activeTests = 0;
const pendingQueue = [];

function createAbortError() {
  if (typeof DOMException !== "undefined") {
    return new DOMException("Aborted", "AbortError");
  }
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

function acquireSlot(signal) {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  if (activeTests < MAX_CONCURRENT_TESTS) {
    activeTests += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const entry = {
      resolve: () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      },
      reject: (err) => {
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
    };
    function onAbort() {
      const idx = pendingQueue.indexOf(entry);
      if (idx !== -1) {
        pendingQueue.splice(idx, 1);
      }
      reject(createAbortError());
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    pendingQueue.push(entry);
  });
}

function releaseSlot() {
  if (pendingQueue.length > 0) {
    const next = pendingQueue.shift();
    next.resolve();
    return;
  }
  activeTests = Math.max(0, activeTests - 1);
}

export function SpeedTestBadge({
  videoId,
  sourceKey,
  sourceName,
  sourceUrl,
  episodes,
}) {
  const cacheKey = `${videoId}-${sourceKey}`;
  const lastEpisodeUrlProp =
    Array.isArray(episodes) && episodes.length > 0
      ? episodes[episodes.length - 1]
      : "";

  const getCachedResult = useCallback(() => {
    if (resultCache.has(cacheKey)) {
      const cached = resultCache.get(cacheKey);
      if (Date.now() - cached.timestamp < CACHE_DURATION) {
        return cached.data;
      }
      resultCache.delete(cacheKey);
    }
    return null;
  }, [cacheKey]);

  const initialResult = getCachedResult();
  const [loading, setLoading] = useState(!initialResult);
  const [result, setResult] = useState(initialResult);
  const [error, setError] = useState(null);

  useEffect(() => {
    let mounted = true;
    const controller = new AbortController();

    async function runTest() {
      // Check cache again in case another component populated it after render.
      const cached = getCachedResult();
      if (cached) {
        setResult(cached);
        setLoading(false);
        return;
      }

      let slotAcquired = false;
      try {
        setLoading(true);
        await acquireSlot(controller.signal);
        slotAcquired = true;

        if (!mounted || controller.signal.aborted) return;

        let targetEpisodeUrl = lastEpisodeUrlProp;
        if (!targetEpisodeUrl) {
          const detail = await getVideoDetail(
            videoId,
            sourceKey,
            sourceName,
            sourceUrl,
          );

          if (!detail || !detail.episodes || detail.episodes.length === 0) {
            throw new Error("No episodes found");
          }
          targetEpisodeUrl = detail.episodes[detail.episodes.length - 1];
        }

        if (!mounted || controller.signal.aborted) return;

        const testResult = await testStreamUrl(
          targetEpisodeUrl,
          "GET",
          12000,
          true,
          controller.signal,
        );

        if (!mounted || controller.signal.aborted) return;

        // Cache the result with timestamp
        resultCache.set(cacheKey, {
          data: testResult,
          timestamp: Date.now(),
        });

        setResult(testResult);
      } catch (err) {
        if (mounted && !controller.signal.aborted) {
          setError(err.message);
          console.error("Speed test error:", err);
        }
      } finally {
        if (slotAcquired) {
          releaseSlot();
        }
        if (mounted) {
          setLoading(false);
        }
      }
    }

    if (videoId && sourceUrl) {
      runTest();
    }

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [
    videoId,
    sourceKey,
    sourceUrl,
    cacheKey,
    getCachedResult,
    sourceName,
    lastEpisodeUrlProp,
  ]);

  if (loading) {
    return (
      <div className="absolute top-2 left-2 z-10">
        <span className="bg-surface-light/95 backdrop-blur-sm text-muted text-[11px] px-2 py-1 rounded-md flex items-center gap-1 animate-pulse">
          <MaterialSymbolsRefreshRounded className="text-[12px] animate-spin" />
          测速中...
        </span>
      </div>
    );
  }

  if (error || !result || !result.success) {
    return null;
  }

  let speedText = "";
  const speedBps = result.downloadSpeed;

  if (Number.isFinite(speedBps) && speedBps > 0) {
    if (speedBps >= 1048576) {
      speedText = `${(speedBps / 1048576).toFixed(1)} MB/s`;
    } else if (speedBps >= 1024) {
      speedText = `${(speedBps / 1024).toFixed(1)} KB/s`;
    } else {
      speedText = `${Math.round(speedBps)} B/s`;
    }
  }

  return (
    <div className="absolute top-2 left-2 z-10">
      <div className="bg-surface-light/95 text-ink shadow-sm backdrop-blur-md rounded-md px-2 py-1 flex flex-col items-start gap-0.5 min-w-[50px]">
        <span className="text-[11px] font-semibold leading-4">{result.responseTime}ms</span>
        {speedText && (
          <span className="text-[11px] font-medium leading-4 whitespace-nowrap text-muted">
            {speedText}
          </span>
        )}
      </div>
    </div>
  );
}
