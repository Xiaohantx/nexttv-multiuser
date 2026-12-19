import { useState, useEffect, useRef, useCallback } from "react";
import { useSettingsStore } from "@/store/useSettingsStore";
import { getVideoDetail } from "@/lib/cmsApi";
import { scrapeDoubanDetails } from "@/lib/getDouban";
import { usePlayHistoryStore } from "@/store/usePlayHistoryStore";

export const VIDEO_LOAD_TIMEOUT_MS = 15000;
export const DOUBAN_ACTORS_TIMEOUT_MS = 5000;

export function useVideoData(id, source, setCurrentEpisodeIndex, options = {}) {
  const timeoutMs = options?.timeoutMs ?? VIDEO_LOAD_TIMEOUT_MS;
  const [videoDetail, setVideoDetail] = useState(null);
  const [doubanActors, setDoubanActors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [errorType, setErrorType] = useState(null);
  const [retryToken, setRetryToken] = useState(0);
  const completedLoadRef = useRef(null);
  const sourceUrl = useSettingsStore((state) => state.videoSources.find((item) => item.key === source)?.url);
  const loadKey = JSON.stringify([id, source, sourceUrl]);
  const retry = useCallback(() => {
    completedLoadRef.current = null;
    setRetryToken((token) => token + 1);
  }, []);

  useEffect(() => {
    if (completedLoadRef.current === loadKey) return;
    let cancelled = false;
    let timeoutId;

    async function loadData() {
      if (!id || !source) {
        if (!cancelled) {
          setVideoDetail(null);
          setDoubanActors([]);
          setError("Missing necessary parameters");
          setErrorType("missing-params");
          setLoading(false);
        }
        return;
      }

      const videoSources = useSettingsStore.getState().videoSources;
      const sourceConfig = videoSources.find((s) => s.key === source);
      const playRecord = usePlayHistoryStore
        .getState()
        .playHistory.find((item) => item.source === source && item.id === id);
      if (!sourceConfig) {
        if (!cancelled) {
          setVideoDetail(null);
          setDoubanActors([]);
          setError("Video source not found");
          setErrorType("source-not-found");
          setLoading(false);
        }
        return;
      }

      if (!cancelled) {
        setError(null);
        setErrorType(null);
        setLoading(true);
        setVideoDetail(null);
        setDoubanActors([]);
      }

      try {
        const timeoutTask = new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            const timeoutError = new Error("Load timeout");
            timeoutError.name = "TimeoutError";
            reject(timeoutError);
          }, timeoutMs);
        });

        const videoDetailData = await Promise.race([
          getVideoDetail(id, source, sourceConfig.name, sourceConfig.url),
          timeoutTask,
        ]);
        if (cancelled) return;
        setCurrentEpisodeIndex(playRecord?.currentEpisodeIndex || 0);
        setVideoDetail(videoDetailData);
        setLoading(false);
        completedLoadRef.current = loadKey;
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to load data:", err);
        const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || err?.message === "Load timeout";
        setVideoDetail(null);
        setDoubanActors([]);
        setError(isTimeout ? "Load timeout" : "Failed to load data");
        setErrorType(isTimeout ? "timeout" : "failed");
        setLoading(false);
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
      }
    }

    loadData();
    console.log("数据加载运行了");

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    };
  }, [id, source, loadKey, setCurrentEpisodeIndex, retryToken, timeoutMs]);

  const doubanId = videoDetail?.douban_id;

  // 演员信息为次要数据：独立异步加载，失败或超时静默降级，不阻塞起播也不改变失败态。
  useEffect(() => {
    if (!doubanId) return;
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DOUBAN_ACTORS_TIMEOUT_MS);

    async function loadActors() {
      try {
        const doubanResult = await scrapeDoubanDetails(doubanId, {
          signal: controller.signal,
        });
        if (cancelled) return;
        if (doubanResult?.code === 200 && doubanResult.data) {
          const doubanImageProxy = useSettingsStore.getState().doubanImageProxy;
          const actorsData = doubanResult.data.map((actor) => ({
            ...actor,
            avatar: doubanImageProxy === 'server' ? `/api/douban/image?url=${encodeURIComponent(actor.avatar)}` : actor.avatar.replace(
              /img\d+\.doubanio\.com/g,
              doubanImageProxy,
            ),
          }));
          setDoubanActors(actorsData);
        } else {
          console.warn(
            "Failed to fetch Douban actor data:",
            doubanResult?.reason?.message,
          );
        }
      } catch (err) {
        if (!cancelled) {
          console.warn("Failed to fetch Douban actor data:", err?.message);
        }
      } finally {
        clearTimeout(timeoutId);
      }
    }

    loadActors();
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [doubanId]);

  return {
    videoDetail,
    doubanActors,
    loading,
    error,
    errorType,
    retry,
  };
}
