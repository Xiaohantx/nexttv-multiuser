import { useEffect } from "react";
import { usePlayer } from "@/hooks/usePlayer";
import { useSettingsStore } from "@/store/useSettingsStore";
import { replaceDanmakuLoader } from "@/lib/artplayerDanmaku";
import { createDanmakuLoaderDirect } from "@/lib/danmakuApi";

export const PLAYBACK_TIMEOUT_MS = 15000;

export function watchPlaybackFailure(art, { onPlaybackError, playbackTimeoutMs = PLAYBACK_TIMEOUT_MS }) {
  let failed = false;
  let timer;
  const fail = (reason) => {
    if (failed) return;
    failed = true;
    if (timer !== undefined) clearTimeout(timer);
    onPlaybackError(reason);
  };
  if (!art) {
    fail("playback");
    return () => {};
  }

  const handleReady = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const handleError = () => fail("playback");

  timer = setTimeout(() => fail("timeout"), playbackTimeoutMs);
  art.on("video:canplay", handleReady);
  art.on("video:playing", handleReady);
  art.on("video:error", handleError);
  art.on("error", handleError);

  return () => {
    if (timer !== undefined) clearTimeout(timer);
    art.off?.("video:canplay", handleReady);
    art.off?.("video:playing", handleReady);
    art.off?.("video:error", handleError);
    art.off?.("error", handleError);
  };
}

export function VideoPlayer({
  videoDetail,
  currentEpisodeIndex,
  setCurrentEpisodeIndex,
  loadManualDanmakuRef,
  onPlaybackError,
  playbackTimeoutMs = PLAYBACK_TIMEOUT_MS,
}) {
  const { artRef, artPlayerRef } = usePlayer({
    videoDetail,
    currentEpisodeIndex,
    setCurrentEpisodeIndex,
  });

  // Expose an imperative method via ref for manual danmaku loading
  // This avoids state/effect indirection and works reliably for repeated calls
  useEffect(() => {
    if (!loadManualDanmakuRef) return;

    loadManualDanmakuRef.current = (episodeId, sourceUrl = "") => {
      if (!artPlayerRef.current || !episodeId) return;

      const { danmakuSources } = useSettingsStore.getState();
      const hasEnabledDanmaku = danmakuSources.some((s) => s.enabled);

      if (hasEnabledDanmaku) {
        const danmakuPlugin =
          artPlayerRef.current.plugins.artplayerPluginDanmuku;
        void replaceDanmakuLoader(
          danmakuPlugin,
          createDanmakuLoaderDirect(danmakuSources, episodeId, sourceUrl),
        );
        danmakuPlugin.show();
        artPlayerRef.current.notice.show = "弹幕已切换";
        console.log("手动弹幕加载已触发, episodeId:", episodeId);
      } else {
        artPlayerRef.current.notice.show = "请先启用弹幕源";
      }
    };

    return () => {
      if (loadManualDanmakuRef) {
        loadManualDanmakuRef.current = null;
      }
    };
  }, [loadManualDanmakuRef, artPlayerRef]);

  // 播放就绪超时或播放器报错时通知页面进入统一失败态（15s 与加载超时同态）。
  useEffect(() => {
    if (!videoDetail?.episodes?.[currentEpisodeIndex]) return;
    if (typeof onPlaybackError !== "function") return;

    return watchPlaybackFailure(artPlayerRef.current, {
      onPlaybackError,
      playbackTimeoutMs,
    });
  }, [videoDetail, currentEpisodeIndex, artPlayerRef, onPlaybackError, playbackTimeoutMs]);

  return (
    <div className="relative w-full h-full bg-black overflow-hidden group">
      {videoDetail?.episodes?.[currentEpisodeIndex] ? (
        <div ref={artRef} className="w-full h-full" />
      ) : (
        <div className="w-full h-full flex flex-col gap-2 items-center justify-center px-4 text-center text-white">
          <span className="text-sm font-medium">暂无可播放集数</span>
          <span className="text-xs text-white/60">请返回搜索页尝试其他视频来源</span>
        </div>
      )}
    </div>
  );
}
