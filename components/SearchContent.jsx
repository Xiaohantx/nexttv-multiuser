"use client";

import { useState, useEffect, useRef, useEffectEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { MovieCard } from "@/components/MovieCard";
import { SkeletonCard } from "@/components/SkeletonCard";
import { SearchBox } from "@/components/SearchBox";
import { Pagination } from "@/components/Pagination";
import { MediaTypeSwitch } from "@/components/MediaTypeSwitch";
import { ResultItem } from "@/components/ResultItem";
import { useSettingsStore } from "@/store/useSettingsStore";
import { pushBrowseRoute } from "@/store/useBrowseScrollStore";
import { useSearchHistoryStore } from "@/store/useSearchHistoryStore";
import { useBrowseScrollRestoration } from "@/hooks/useBrowseScrollRestoration";
import { useRetainedRoute } from "@/hooks/useRetainedRoute";
import { searchVideos } from "@/lib/cmsApi";
import {
  MaterialSymbolsSearchRounded,
} from "@/components/icons";

export const SEARCH_TIMEOUT_MS = 15000;
const SEARCH_FAILED_MESSAGE = "搜索失败，请重试";
const NO_RESULTS_MESSAGE = "未找到相关影片，试试其他关键词";

export default function SearchContent({ searchTimeoutMs = SEARCH_TIMEOUT_MS }) {
  const { pathname: retainedPathname, searchParams } = useRetainedRoute();
  const globalPathname = usePathname();
  const globalSearchParams = useSearchParams();
  const isCurrentRoute = retainedPathname === globalPathname
    && searchParams.toString() === globalSearchParams.toString();
  const router = useRouter();
  const query = searchParams.get("q") || "";
  const pageParam = Number(searchParams.get("page"));
  const [searchState, setSearchState] = useState(null);
  const searchRunRef = useRef(null);
  const requestIdRef = useRef(0);
  const activeControllerRef = useRef(null);
  const [retryCount, setRetryCount] = useState(0);
  const typeParam = searchParams.get("type");
  const fromShort = searchParams.get("from") === "short";
  const mediaType = ["movie", "tv", "short"].includes(typeParam) ? typeParam : "all";
  const videoSources = useSettingsStore((state) => state.videoSources);
  const searchHistory = useSearchHistoryStore((state) => state.searchHistory);

  const getSearchOptions = useEffectEvent(() => ({
    videoSources,
    preferShort: fromShort || mediaType === "short",
  }));

  // 只显示已激活的源
  const enabledSources = videoSources.filter((s) => s.enabled);
  // 稳定的依赖值，避免 Zustand hydration 引用变化触发重复请求
  const enabledSourceKeys = JSON.stringify(enabledSources.map((s) => [s.key, s.url]));
  // 从 URL 参数读取源过滤，支持 "all"；默认聚合并搜索全部可用视频源
  const sourceParam = searchParams.get("source");
  const sourceFilter =
    sourceParam === "all"
      ? enabledSources.length > 0
        ? "all"
        : ""
      : sourceParam && enabledSources.some((s) => s.key === sourceParam)
        ? sourceParam
        : enabledSources.length > 1
          ? "all"
          : enabledSources.length === 1
            ? enabledSources[0].key
            : "";
  const invalidSource = Boolean(sourceParam) && sourceParam !== sourceFilter;
  const currentPage = !invalidSource && Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const searchKey = JSON.stringify([query, enabledSourceKeys, currentPage, sourceFilter, fromShort, retryCount]);
  const canSearch = Boolean(query.trim() && sourceFilter);
  const currentSearch = canSearch && searchState?.key === searchKey ? searchState : null;
  const results = currentSearch?.results ?? [];
  const isSearching = canSearch && !currentSearch?.done;
  const error = currentSearch?.error;
  const pageCount = currentSearch?.pageCount ?? 1;

  const setMediaType = (type) => {
    const params = new URLSearchParams(searchParams);
    if (type === "all") params.delete("type");
    else params.set("type", type);
    if (sourceFilter) params.set("source", sourceFilter);
    pushBrowseRoute(router, `/search?${params.toString()}`, { scroll: false });
  };

  function handlePageChange(page) {
    const params = new URLSearchParams(searchParams);
    if (page <= 1) {
      params.delete("page");
    } else {
      params.set("page", String(page));
    }
    if (sourceFilter) params.set("source", sourceFilter);
    pushBrowseRoute(router, `/search?${params.toString()}`, { scroll: false });
  }

  function handleSourceChange(sourceKey) {
    const params = new URLSearchParams(searchParams);
    params.set("source", sourceKey);
    params.delete("page");
    pushBrowseRoute(router, `/search?${params.toString()}`, { scroll: false });
  }

  useEffect(() => {
    if (!canSearch) {
      searchRunRef.current = null;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      return;
    }
    // A retained route can render once with its old snapshot before the layout
    // effect syncs to a new URL. Wait for the sync so a new ?q= never resumes
    // or searches with the stale keyword.
    if (!isCurrentRoute) {
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      return;
    }

    // Activity aborts pending requests when a user opens a result. Keep the cards
    // and resume only unfinished sources when the search is shown again.
    if (searchRunRef.current?.key !== searchKey) {
      searchRunRef.current = {
        key: searchKey,
        results: [],
        sourceKeys: new Set(),
        resultKeys: new Set(),
        failures: 0,
        done: false,
        error: null,
        pageCount: 1,
      };
    }

    const run = searchRunRef.current;
    if (run.done) return;

    const requestId = ++requestIdRef.current;
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const isCurrent = () => requestId === requestIdRef.current && !controller.signal.aborted;
    let timeoutId;

    const publish = () => {
      if (!isCurrent()) return;
      setSearchState({
        key: searchKey,
        results: run.results,
        completedSources: run.sourceKeys.size,
        pageCount: run.pageCount,
        done: run.done,
        error: run.error,
      });
    };

    const failRun = () => {
      if (!isCurrent() || run.results.length > 0) return;
      run.error = SEARCH_FAILED_MESSAGE;
      run.done = true;
      publish();
      controller.abort();
    };

    timeoutId = setTimeout(() => {
      if (!isCurrent() || run.done) return;
      if (run.results.length > 0) {
        run.done = true;
        publish();
        controller.abort();
      } else {
        failRun();
      }
    }, searchTimeoutMs);

    const { videoSources, preferShort } = getSearchOptions();

    async function performSearch() {
      try {
        await searchVideos(
          query,
          videoSources,
          currentPage,
          sourceFilter,
          controller.signal,
          {
            preferShort,
            skipSourceKeys: run.sourceKeys,
            onSourceResult({ sourceKey, results: sourceResults, pageCount, failed }) {
              if (!isCurrent()) return;
              run.sourceKeys.add(sourceKey);
              if (failed) run.failures += 1;
              const count = Number(pageCount);
              if (Number.isSafeInteger(count) && count > run.pageCount) run.pageCount = count;

              const fresh = sourceResults.filter((movie) => {
                const key = `${movie.source}-${movie.id}`;
                if (run.resultKeys.has(key)) return false;
                run.resultKeys.add(key);
                return true;
              });
              if (fresh.length > 0) {
                run.results = [...run.results, ...fresh];
              }
              publish();
            },
          },
        );
        if (!isCurrent()) return;
        if (run.results.length === 0) {
          run.error = run.sourceKeys.size > 0 && run.sourceKeys.size === run.failures
            ? SEARCH_FAILED_MESSAGE
            : null;
        }
      } catch (err) {
        if (!isCurrent()) return;
        console.error("搜索错误:", err);
        if (run.results.length === 0) run.error = SEARCH_FAILED_MESSAGE;
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
          timeoutId = undefined;
        }
        if (isCurrent()) {
          run.done = true;
          publish();
        }
        if (activeControllerRef.current === controller) activeControllerRef.current = null;
      }
    }

    void performSearch();
    return () => {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      controller.abort();
      if (activeControllerRef.current === controller) activeControllerRef.current = null;
    };
  }, [canSearch, isCurrentRoute, query, currentPage, sourceFilter, searchKey, searchTimeoutMs]);

  // 根据媒体类型和视频源过滤结果
  const filteredResults = results.filter((result) => {
    // 媒体类型筛选
    let matchMediaType = true;
    if (mediaType === "movie") {
      matchMediaType = result.type === "movie";
    } else if (mediaType === "tv") {
      matchMediaType = result.type === "tv";
    } else if (mediaType === "short") {
      matchMediaType = result.type === "short";
    }

    // 视频源筛选
    const matchSource =
      sourceFilter && sourceFilter !== "all" ? result.source === sourceFilter : true;

    return matchMediaType && matchSource;
  });

  useBrowseScrollRestoration(!isSearching || filteredResults.length > 0);

  // Render content based on search state - clearer than nested ternaries
  function renderContent() {
    if (query && enabledSources.length === 0) {
      return <div role="status" className="empty-state"><h2 className="font-display text-xl font-semibold text-ink">还没有启用的视频源</h2><p className="text-sm text-muted">启用一个视频源后，就可以搜索影片。</p><Link href="/settings" className="ui-button ui-button-primary">设置视频源</Link></div>;
    }
    if (isSearching && filteredResults.length === 0) {
      return (
        <div className="flex flex-col gap-4">
          <p role="status" className="flex min-h-11 items-center gap-2 text-sm text-muted">
            <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-primary" />
            正在搜索…
          </p>
          <div aria-busy="true" aria-label="正在搜索影片" className="content-grid">
            {Array.from({ length: 12 }).map((_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        </div>
      );
    }

    if (error && results.length === 0) {
      return (
        <div role="alert" className="empty-state">
          <div className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-dark" aria-hidden="true"><MaterialSymbolsSearchRounded className="text-2xl" /></div>
          <h2 className="font-display text-xl font-semibold text-ink">{SEARCH_FAILED_MESSAGE}</h2>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            {sourceFilter !== "all" && enabledSources.length > 1 && (
              <button type="button" onClick={() => handleSourceChange("all")} className="ui-button">在全部视频源中搜索</button>
            )}
            <button type="button" onClick={() => setRetryCount((count) => count + 1)} className="ui-button ui-button-primary">重试</button>
          </div>
        </div>
      );
    }

    if (currentSearch?.done && results.length === 0) {
      return (
        <div role="status" className="empty-state">
          <div className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-dark" aria-hidden="true"><MaterialSymbolsSearchRounded className="text-2xl" /></div>
          <h2 className="font-display text-xl font-semibold text-ink">{NO_RESULTS_MESSAGE}</h2>
          {sourceFilter !== "all" && enabledSources.length > 1 && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              <button type="button" onClick={() => handleSourceChange("all")} className="ui-button ui-button-primary">在全部视频源中搜索</button>
            </div>
          )}
        </div>
      );
    }

    if (query && results.length > 0) {
      return (
        <>
          {filteredResults.length === 0 && (
            <div className="empty-state">
              <p className="text-sm text-muted">当前分类暂无匹配影片，试试其他类型或视频源。</p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {sourceFilter !== "all" && enabledSources.length > 1 && (
                  <button type="button" className="ui-button ui-button-primary" onClick={() => handleSourceChange("all")}>在全部视频源中搜索</button>
                )}
                {mediaType !== "all" && <button type="button" className="ui-button" onClick={() => setMediaType("all")}>查看全部类型</button>}
              </div>
            </div>
          )}
          <div className="content-grid">
            {filteredResults.map((movie, index) => (
              <ResultItem key={`${movie.source}-${movie.id}`} index={index}>
                <MovieCard
                  movie={movie}
                  remark={sourceFilter === "all" ? movie.source_name : undefined}
                  eager={index < 6}
                />
              </ResultItem>
            ))}
          </div>

          {!isSearching && pageCount > 1 && (
            <Pagination
              currentPage={currentPage}
              pageCount={pageCount}
              onPageChange={handlePageChange}
            />
          )}
        </>
      );
    }

    // Reuse actual history instead of filling the initial view with a large card.
    return (
      <div>
        {searchHistory.length > 0 && <section aria-labelledby="recent-searches-heading" className="mb-6"><h2 id="recent-searches-heading" className="font-display text-lg font-semibold text-ink mb-3">最近搜索</h2><div className="flex flex-wrap gap-2">{searchHistory.map((term) => <Link key={term} href={`/search?q=${encodeURIComponent(term)}`} className="ui-button max-w-full"><span className="truncate">{term}</span></Link>)}</div></section>}
        <div className="empty-state">
          <div className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-dark" aria-hidden="true"><MaterialSymbolsSearchRounded className="text-2xl" /></div>
          <h2 className="font-display text-xl font-semibold text-ink">从片名开始</h2>
          <p className="text-sm leading-7 text-muted">搜索电影、电视剧或短剧，也可以按视频源浏览。</p>
          <Link href="/source-browse" className="ui-button">浏览视频源</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1440px] flex flex-col gap-5 sm:gap-6 pt-5 sm:pt-6 page-enter">
      <section aria-labelledby="search-heading" className="relative z-30 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:items-center">
        <div className="min-w-0">
          <h1 id="search-heading" className="page-heading flex flex-wrap items-baseline gap-3">
            {query ? "搜索结果" : "搜索影片"}
            {isSearching && sourceFilter === "all" && (
              <span role="status" className="font-sans text-xs font-normal text-muted tabular-nums">
                已完成 {currentSearch?.completedSources ?? 0}/{enabledSources.length} 个源
              </span>
            )}
            {query && !isSearching && !error && results.length > 0 && <span role="status" className="font-sans text-xs font-normal text-muted tabular-nums">本页 {filteredResults.length} 个结果</span>}
          </h1>
        </div>
        <SearchBox key={query} initialValue={query} onSearch={(value) => {
          const params = new URLSearchParams(searchParams);
          params.set("q", value);
          params.delete("page");
          params.delete("from");
          if (sourceFilter && sourceFilter !== "all") params.set("source", sourceFilter);
          else params.delete("source");
          pushBrowseRoute(router, `/search?${params.toString()}`, { scroll: false });
        }} />
      </section>

      <section aria-label="搜索筛选" className="flex flex-col gap-2 xl:flex-row xl:items-center xl:gap-4">
        <div className="self-start max-w-full"><MediaTypeSwitch value={mediaType} onChange={setMediaType} includeAll /></div>

        {query && enabledSources.length > 0 && (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="hidden sm:block text-xs text-muted shrink-0">视频源</span>
            <div aria-label="视频源筛选" className="flex flex-1 min-w-0 gap-1 overflow-x-auto custom-scrollbar py-1">
              {enabledSources.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleSourceChange("all")}
                  aria-pressed={sourceFilter === "all"}
                  className="filter-chip btn-press"
                >
                  全部源
                </button>
              )}
              {enabledSources.map((source) => (
                <button type="button" key={source.key} onClick={() => handleSourceChange(source.key)} aria-pressed={source.key === sourceFilter} className="filter-chip btn-press">{source.name}</button>
              ))}
            </div>
          </div>
        )}
      </section>

      <div>{renderContent()}</div>
    </div>
  );
}
