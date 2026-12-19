"use client";

import { useRetainedRoute } from "@/hooks/useRetainedRoute";
import { Suspense, useState, useLayoutEffect, useRef, useCallback } from "react";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { useVideoData } from "@/hooks/useVideoData";
import { VideoPlayer } from "@/components/VideoPlayer";
import { FavoriteButton } from "@/components/FavoriteButton";
import { EpisodeList } from "@/components/EpisodeList";
import { useSettingsStore } from "@/store/useSettingsStore";
import { getPlaybackRecoveryActions } from "@/lib/playRecovery";
import {
  MaterialSymbolsHomeOutlineRounded,
  MaterialSymbolsMovieOutlineRounded,
  MaterialSymbolsPerson2OutlineRounded,
  MaterialSymbolsChevronLeftRounded,
  MaterialSymbolsChevronRightRounded,
  MaterialSymbolsPlayArrowRounded,
} from "@/components/icons";

const DanmakuSearchModal = dynamic(
  () => import("@/components/DanmakuSearchModal").then((m) => m.DanmakuSearchModal),
  { ssr: false },
);

export default function PlayerPage() {
  return (
    <Suspense fallback={<PlayLoadingState />}>
      <PlayerContent />
    </Suspense>
  );
}

function PlayLoadingState() {
  return (
    <div className="w-full max-w-[1440px] mx-auto pt-4 sm:pt-6 space-y-4 sm:space-y-5" aria-busy="true">
      <p role="status" className="flex min-h-11 items-center gap-2 text-sm text-muted">
        <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-primary" />
        正在加载播放信息…
      </p>
      <div aria-hidden="true" className="watch-layout">
        <div className="watch-card">
          <div className="watch-screen skeleton-dark" />
          <div className="watch-meta p-5 space-y-3">
            <div className="h-5 w-2/5 rounded-md skeleton-dark" />
            <div className="h-3 w-1/3 rounded-md skeleton-dark" />
            <div className="flex gap-2 pt-1">
              <div className="h-11 w-20 rounded-lg skeleton-dark" />
              <div className="h-11 w-20 rounded-lg skeleton-dark" />
            </div>
          </div>
        </div>
        <div className="watch-sidebar hidden lg:block">
          <div className="episode-panel rounded-2xl bg-surface-light p-4">
            <div className="h-5 w-16 rounded-md skeleton" />
            <div className="h-3 w-24 mt-3 rounded-md skeleton" />
            <div className="mt-6 grid grid-cols-5 gap-2">
              {Array.from({ length: 25 }).map((_, index) => <div key={index} className="h-11 rounded-lg skeleton" />)}
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="pt-4 flex gap-5">
        <div className="w-24 aspect-2/3 shrink-0 rounded-xl skeleton" />
        <div className="flex-1 space-y-3 py-1">
          <div className="h-5 w-24 rounded-md skeleton" />
          <div className="h-3 w-full rounded-md skeleton" />
          <div className="h-3 w-4/5 rounded-md skeleton" />
          <div className="h-3 w-3/5 rounded-md skeleton" />
        </div>
      </div>
    </div>
  );
}

export function PlaybackFailureView({ title, enabledSourceCount, onRetry }) {
  const actions = getPlaybackRecoveryActions({ title, enabledSourceCount });
  const displayTitle = typeof title === "string" ? title.trim() : "";
  return (
    <div className="w-full max-w-[1440px] mx-auto pt-4 sm:pt-6 space-y-4 sm:space-y-5 page-enter">
      {displayTitle && (
        <header className="min-w-0">
          <h1 className="text-xl sm:text-2xl leading-snug font-semibold text-ink break-words [overflow-wrap:anywhere]">{displayTitle}</h1>
        </header>
      )}
      <div role="alert" className="empty-state surface-panel w-full">
        <div aria-hidden="true" className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-dark">
          <MaterialSymbolsMovieOutlineRounded className="text-2xl" />
        </div>
        <h2 className="font-display text-xl font-semibold text-ink">播放失败，请重试</h2>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          <button type="button" className="ui-button ui-button-primary btn-press" onClick={onRetry}>重试</button>
          {actions.map((action) => (
            <Link key={action.key} href={action.href} className="ui-button">{action.label}</Link>
          ))}
          <Link href="/" className="ui-button">返回首页</Link>
        </div>
      </div>
    </div>
  );
}

function PlayerContent() {
  const { params, searchParams } = useRetainedRoute();
  const id = params.id;
  const source = searchParams.get("source");
  const [currentEpisodeIndex, setCurrentEpisodeIndex] = useState(0);
  const [episodesCollapsed, setEpisodesCollapsed] = useState(false);
  const [showDanmakuModal, setShowDanmakuModal] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [playbackErrorKey, setPlaybackErrorKey] = useState(null);
  const [playerRetryKey, setPlayerRetryKey] = useState(0);
  const loadManualDanmakuRef = useRef(null);
  const { videoDetail, doubanActors, loading, error, retry } = useVideoData(id, source, setCurrentEpisodeIndex);
  const videoSources = useSettingsStore((state) => state.videoSources);
  const enabledSourceCount = videoSources.filter((item) => item.enabled).length;
  const playbackKey = `${id}::${source}`;
  const playbackFailed = playbackErrorKey === playbackKey;

  useLayoutEffect(() => () => setShowDanmakuModal(false), []);

  const handleDanmakuEpisodeConfirm = useCallback((episodeId, sourceUrl = "") => {
    loadManualDanmakuRef.current?.(episodeId, sourceUrl);
  }, []);

  const handleCloseDanmakuModal = useCallback(() => {
    setShowDanmakuModal(false);
  }, []);

  const handlePlaybackError = useCallback(() => {
    setPlaybackErrorKey(`${id}::${source}`);
  }, [id, source]);

  const handleRetry = useCallback(() => {
    setPlaybackErrorKey(null);
    setPlayerRetryKey((key) => key + 1);
    retry();
  }, [retry]);

  if (error) {
    return <PlaybackFailureView title={videoDetail?.title} enabledSourceCount={enabledSourceCount} onRetry={handleRetry} />;
  }

  if (loading || !videoDetail) return <PlayLoadingState />;

  if (playbackFailed) {
    return <PlaybackFailureView title={videoDetail.title} enabledSourceCount={enabledSourceCount} onRetry={handleRetry} />;
  }

  const episodeCount = videoDetail.episodes?.length || 0;
  const episodeTitle = episodeCount === 0 ? "暂无可播放集数" : videoDetail.episodes_titles?.[currentEpisodeIndex] || (episodeCount === 1 ? "正片" : `第 ${currentEpisodeIndex + 1} 集`);
  const typeName = videoDetail.type_name || ({ movie: "电影", tv: "电视剧", short: "短剧" }[videoDetail.type] || "影片");
  const sourceName = videoDetail.source_name || source || "未知来源";
  const actors = doubanActors.length > 0 ? doubanActors : (videoDetail.actors || []);

  if (episodeCount === 0) {
    return (
      <div className="w-full max-w-[1440px] mx-auto pt-4 sm:pt-6 space-y-4 sm:space-y-5 page-enter">
        <nav aria-label="当前位置" className="flex min-h-11 items-center gap-2 text-xs sm:text-sm text-muted min-w-0">
          <Link href="/" className="flex min-h-11 items-center gap-1 hover:text-primary-dark transition-colors shrink-0">
            <MaterialSymbolsHomeOutlineRounded className="text-lg" aria-hidden="true" /> 首页
          </Link>
          <MaterialSymbolsChevronRightRounded className="text-base shrink-0 text-muted/60" aria-hidden="true" />
          <span className="shrink-0">{typeName}</span>
          <MaterialSymbolsChevronRightRounded className="text-base shrink-0 text-muted/60" aria-hidden="true" />
          <span aria-current="page" className="truncate text-ink">{videoDetail.title}</span>
        </nav>
        <header className="min-w-0">
          <h1 className="text-xl sm:text-2xl leading-snug font-semibold text-ink break-words [overflow-wrap:anywhere]">{videoDetail.title}</h1>
        </header>
        <section role="status" className="empty-state surface-panel w-full">
          <div aria-hidden="true" className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-dark">
            <MaterialSymbolsMovieOutlineRounded className="text-2xl" />
          </div>
          <h2 className="font-display text-xl font-semibold text-ink">暂无可播放集数</h2>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            <Link href="/search" className="ui-button ui-button-primary">返回搜索结果</Link>
            <Link href="/" className="ui-button">返回首页</Link>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1440px] mx-auto pt-4 sm:pt-6 space-y-4 sm:space-y-5 page-enter">
      <nav aria-label="当前位置" className="flex min-h-11 items-center gap-2 text-xs sm:text-sm text-muted min-w-0">
        <Link href="/" className="flex min-h-11 items-center gap-1 hover:text-primary-dark transition-colors shrink-0">
          <MaterialSymbolsHomeOutlineRounded className="text-lg" aria-hidden="true" /> 首页
        </Link>
        <MaterialSymbolsChevronRightRounded className="text-base shrink-0 text-muted/60" aria-hidden="true" />
        <span className="shrink-0">{typeName}</span>
        <MaterialSymbolsChevronRightRounded className="text-base shrink-0 text-muted/60" aria-hidden="true" />
        <span aria-current="page" className="truncate text-ink">{videoDetail.title}</span>
      </nav>

      <header className="min-w-0">
        <h1 className="text-xl sm:text-2xl leading-snug font-semibold text-ink break-words [overflow-wrap:anywhere]">{videoDetail.title}</h1>
      </header>

      <div className="watch-layout" data-theater={episodesCollapsed || episodeCount === 0}>
        <section aria-label="视频播放" className="watch-card">
          <div className="watch-screen">
            <VideoPlayer
              key={`${id}-${playerRetryKey}`}
              videoDetail={videoDetail}
              currentEpisodeIndex={currentEpisodeIndex}
              setCurrentEpisodeIndex={setCurrentEpisodeIndex}
              loadManualDanmakuRef={loadManualDanmakuRef}
              onPlaybackError={handlePlaybackError}
            />
          </div>

          <div className="watch-meta px-4 py-4 sm:px-5 sm:py-5 flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="text-sm sm:text-base font-semibold text-ink break-words">当前集：{episodeTitle}</span>
                <span className="inline-flex min-h-7 max-w-full items-center rounded-md bg-surface-active px-2 py-0.5 text-xs text-muted break-words" aria-label={`当前来源：${sourceName}`} title={sourceName}>来源：{sourceName}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                {videoDetail.year && videoDetail.year !== "unknown" && <span>{videoDetail.year}</span>}
                <span>{typeName}</span>
                {episodeCount > 1 && <span>共 {episodeCount} 集</span>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <FavoriteButton source={source} id={id} videoDetail={videoDetail} showLabel />
              <button type="button" className="ui-button btn-press" onClick={() => setShowDanmakuModal(true)} title="手动搜索并匹配弹幕" aria-label="手动搜索弹幕">
                <span aria-hidden="true" className="flex size-5 items-center justify-center rounded border border-muted/40 text-xs text-muted">弹</span>
                弹幕
              </button>
              {episodeCount > 1 && (
                <button type="button" className="ui-button ui-button-primary btn-press" disabled={currentEpisodeIndex >= episodeCount - 1} onClick={() => setCurrentEpisodeIndex((index) => Math.min(index + 1, episodeCount - 1))}>
                  <MaterialSymbolsPlayArrowRounded className="text-lg" aria-hidden="true" /> 下一集
                </button>
              )}
              {episodesCollapsed && (
                <button type="button" className="ui-button hidden lg:inline-flex" onClick={() => setEpisodesCollapsed(false)} aria-controls="episode-panel" aria-expanded="false">
                  <MaterialSymbolsChevronLeftRounded className="text-lg" aria-hidden="true" /> 显示选集
                </button>
              )}
            </div>
          </div>
        </section>

        <aside className="watch-sidebar">
          <EpisodeList
            episodes={videoDetail.episodes}
            episodesTitles={videoDetail.episodes_titles}
            currentEpisodeIndex={currentEpisodeIndex}
            onEpisodeClick={setCurrentEpisodeIndex}
            onCollapse={() => setEpisodesCollapsed(true)}
          />
        </aside>
      </div>

      <section aria-labelledby="video-info-heading" className="pt-4 sm:pt-5">
        <div className={`grid gap-6 ${actors.length > 0 ? "xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]" : ""}`}>
          <div className="flex min-w-0 gap-4 sm:gap-5">
            <div className="relative aspect-2/3 w-20 sm:w-24 shrink-0 self-start overflow-hidden rounded-xl bg-surface-active border border-line">
              <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-muted">
                <MaterialSymbolsMovieOutlineRounded className="text-3xl" />
              </div>
              {videoDetail.poster && (
                <Image alt={`${videoDetail.title}海报`} className="object-cover" src={videoDetail.poster} fill sizes="96px" unoptimized onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2 id="video-info-heading" className="text-base font-semibold text-ink">剧情简介</h2>
              {videoDetail.genre && <p className="mt-1 text-xs text-muted">{videoDetail.genre}</p>}
              <p id="video-description" className={`mt-3 text-sm leading-7 text-muted break-words ${descExpanded ? "" : "line-clamp-3"}`}>
                {videoDetail.desc || "暂无剧情简介。"}
              </p>
              {videoDetail.desc && (
                <button type="button" onClick={() => setDescExpanded((value) => !value)} className="mt-1 flex min-h-11 items-center gap-1 rounded-md text-xs font-medium text-primary-dark cursor-pointer" aria-expanded={descExpanded} aria-controls="video-description">
                  {descExpanded ? "收起简介" : "展开简介"}
                  <MaterialSymbolsChevronRightRounded className={`text-base transition-transform duration-150 ${descExpanded ? "-rotate-90" : "rotate-90"}`} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {actors.length > 0 && (
            <div className="min-w-0 pt-2 xl:pt-0 xl:pl-6">
              <h2 className="flex items-baseline gap-2 text-base font-semibold text-ink">演员 <span className="text-xs font-normal text-muted">{actors.length} 位</span><span className="ml-auto text-xs font-normal text-muted">横向浏览</span></h2>
              <ul aria-label="演员列表" tabIndex={0} data-player-shortcut-exempt className="mt-4 flex gap-4 overflow-x-auto custom-scrollbar pb-2 rounded-lg">
                {actors.map((actor, idx) => (
                  <li key={actor.id || idx} className="w-16 shrink-0">
                    <div className="relative w-14 h-18 overflow-hidden rounded-lg bg-surface-active border border-line">
                      <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-muted">
                        <MaterialSymbolsPerson2OutlineRounded className="text-2xl" />
                      </div>
                      {actor.avatar && actor.avatar !== "/placeholder-avatar.jpg" && (
                        <Image src={actor.avatar} alt="" fill sizes="56px" className="object-cover" unoptimized onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                      )}
                    </div>
                    <p className="mt-2 text-xs leading-5 font-medium text-ink break-words">{actor.name}</p>
                    {actor.role && <p className="mt-0.5 text-xs leading-5 text-muted break-words">{actor.role}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      <DanmakuSearchModal isOpen={showDanmakuModal} onClose={handleCloseDanmakuModal} initialTitle={videoDetail.title} onEpisodeConfirm={handleDanmakuEpisodeConfirm} />
    </div>
  );
}
