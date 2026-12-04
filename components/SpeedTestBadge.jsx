"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { getVideoDetail } from "@/lib/cmsApi";
import { testStreamUrl } from "@/lib/clientSpeedTest";
import { MaterialSymbolsRefreshRounded } from "@/components/icons";

// 结果缓存：源的质量在十分钟内基本稳定，避免翻页回来全部重测
const CACHE_DURATION = 10 * 60 * 1000;
const STORAGE_PREFIX = "nexttv:speedtest:";
const resultCache = new Map();

// 并发上限：每个测速内部会占两条连接（播放列表 + 分片），降并发才能测准
const MAX_CONCURRENT_TESTS = 2;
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

function readStoredResult(key) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.timestamp >= CACHE_DURATION) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function storeResult(key, data) {
  resultCache.set(key, { data, timestamp: Date.now() });
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      STORAGE_PREFIX + key,
      JSON.stringify({ data, timestamp: Date.now() }),
    );
  } catch {
    // 隐私模式或配额不足时只保留内存缓存
  }
}

function formatTtfb(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function formatSpeed(bps) {
  if (!Number.isFinite(bps) || bps <= 0) return "";
  if (bps >= 1048576) return `${(bps / 1048576).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

function formatBandwidth(bps) {
  if (!Number.isFinite(bps) || bps <= 0) return "";
  const kbps = bps / 1000;
  return kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps 码率` : `${Math.round(kbps)} kbps 码率`;
}

const QUALITY_STYLES = {
  good: { dot: "bg-emerald-500", label: "流畅" },
  fair: { dot: "bg-amber-500", label: "一般" },
  poor: { dot: "bg-red-500", label: "可能卡顿" },
  unknown: { dot: "bg-zinc-400", label: "未知" },
};

export function SpeedTestBadge({
  videoId,
  sourceKey,
  sourceName,
  sourceUrl,
  episodes,
}) {
  const cacheKey = `${videoId}-${sourceKey}`;
  const firstEpisodeUrlProp =
    Array.isArray(episodes) && episodes.length > 0 ? episodes[0] : "";

  const holderRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  const getCachedResult = useCallback(() => {
    // retryNonce 用于让重测跳过缓存（值本身不参与计算）
    void retryNonce;

    const stored = readStoredResult(cacheKey);
    if (stored) {
      resultCache.set(cacheKey, { data: stored, timestamp: Date.now() });
      return stored;
    }

    if (resultCache.has(cacheKey)) {
      const cached = resultCache.get(cacheKey);
      if (Date.now() - cached.timestamp < CACHE_DURATION) {
        return cached.data;
      }
      resultCache.delete(cacheKey);
    }
    return null;
  }, [cacheKey, retryNonce]);

  // 初始缓存只在挂载时读一次，避免每次 render 都去碰 sessionStorage
  const [initialResult] = useState(() => {
    const stored = readStoredResult(cacheKey);
    if (stored) return stored;
    const memory = resultCache.get(cacheKey);
    if (memory && Date.now() - memory.timestamp < CACHE_DURATION) {
      return memory.data;
    }
    return null;
  });

  const [loading, setLoading] = useState(!initialResult);
  const [phase, setPhase] = useState(initialResult ? "done" : "idle");
  const [result, setResult] = useState(initialResult);
  const [error, setError] = useState(null);

  // 卡片进入视口附近才测速，避免整页几十张卡同时抢带宽
  useEffect(() => {
    const el = holderRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return undefined;

    let mounted = true;
    const controller = new AbortController();

    async function runTest() {
      const cached = getCachedResult();
      if (cached) {
        setResult(cached);
        setPhase("done");
        setLoading(false);
        return;
      }

      let slotAcquired = false;
      try {
        setLoading(true);
        setPhase("playlist");
        await acquireSlot(controller.signal);
        slotAcquired = true;

        if (!mounted || controller.signal.aborted) return;

        let targetEpisodeUrl = firstEpisodeUrlProp;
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
          targetEpisodeUrl = detail.episodes[0];
        }

        if (!mounted || controller.signal.aborted) return;

        const testResult = await testStreamUrl(
          targetEpisodeUrl,
          "GET",
          12000,
          true,
          controller.signal,
          {
            onPhase(payload) {
              if (!mounted || controller.signal.aborted) return;
              if (payload.stage === "playlist") {
                setResult((prev) => ({
                  ...(prev || {}),
                  success: payload.success,
                  status: payload.status,
                  ttfb: payload.ttfb,
                  responseTime: payload.ttfb,
                  bandwidth: payload.bandwidth,
                  stage: "playlist",
                }));
                setPhase("segment");
              }
            },
          },
        );

        if (!mounted || controller.signal.aborted) return;

        storeResult(cacheKey, testResult);
        setResult(testResult);
        setPhase("done");
      } catch (err) {
        if (mounted && !controller.signal.aborted) {
          setError(err.message);
          setPhase("error");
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
    visible,
    videoId,
    sourceKey,
    sourceUrl,
    cacheKey,
    getCachedResult,
    sourceName,
    firstEpisodeUrlProp,
  ]);

  function handleRetest(event) {
    event.preventDefault();
    event.stopPropagation();
    resultCache.delete(cacheKey);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(STORAGE_PREFIX + cacheKey);
      } catch {
        // 忽略存储异常
      }
    }
    setResult(null);
    setError(null);
    setPhase("playlist");
    setLoading(true);
    setRetryNonce((value) => value + 1);
  }

  const ttfb = result?.ttfb ?? result?.responseTime ?? null;
  const speedText = formatSpeed(result?.downloadSpeed);
  const quality = result?.quality || "unknown";
  const qualityStyle = QUALITY_STYLES[quality] || QUALITY_STYLES.unknown;

  const wrapperProps = {
    ref: holderRef,
    className: "absolute top-2 left-2 z-20",
  };

  if (!visible) {
    return <div {...wrapperProps} />;
  }

  if (!result && (loading || phase === "playlist")) {
    return (
      <div {...wrapperProps}>
        <span className="bg-surface-light/95 backdrop-blur-sm text-muted text-[11px] px-2 py-1 rounded-md flex items-center gap-1 animate-pulse">
          <MaterialSymbolsRefreshRounded className="text-[12px] animate-spin" />
          测速中...
        </span>
      </div>
    );
  }

  if (!result) {
    return <div {...wrapperProps} />;
  }

  if (!loading && !result.success) {
    return (
      <div {...wrapperProps}>
        <button
          type="button"
          onClick={handleRetest}
          className="bg-surface-light/95 backdrop-blur-sm text-muted text-[11px] px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer"
          title={error || `该源不可用${result.status ? `（HTTP ${result.status}）` : ""}，点击重测`}
          aria-label="该源不可用，点击重测"
        >
          <span className="size-1.5 rounded-full bg-zinc-400" aria-hidden="true" />
          不可用
        </button>
      </div>
    );
  }

  const detailTitle = [
    ttfb ? `首包 ${formatTtfb(ttfb)}` : null,
    result.segmentTtfb ? `分片首包 ${formatTtfb(result.segmentTtfb)}` : null,
    speedText ? `实测 ${speedText}` : null,
    result.bandwidth ? formatBandwidth(result.bandwidth) : null,
    `判定：${qualityStyle.label}`,
    "点击重测",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div {...wrapperProps}>
      <button
        type="button"
        onClick={handleRetest}
        title={detailTitle}
        aria-label={`${detailTitle}`}
        className="bg-surface-light/95 text-ink shadow-sm backdrop-blur-md rounded-md px-2 py-1 flex flex-col items-start gap-0.5 min-w-[52px] cursor-pointer"
      >
        <span className="flex items-center gap-1 text-[11px] font-semibold leading-4">
          <span className={`size-1.5 rounded-full ${qualityStyle.dot}`} aria-hidden="true" />
          {formatTtfb(ttfb) || "--"}
          {loading && phase === "segment" && (
            <MaterialSymbolsRefreshRounded className="text-[10px] animate-spin text-muted" />
          )}
        </span>
        {speedText ? (
          <span
            className={`text-[11px] font-medium leading-4 whitespace-nowrap ${
              quality === "poor" ? "text-red-500" : "text-muted"
            }`}
          >
            {speedText}
          </span>
        ) : null}
      </button>
    </div>
  );
}
