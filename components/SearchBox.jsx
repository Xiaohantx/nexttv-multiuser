"use client";

import { useState, useEffect, useLayoutEffect, useRef, useId } from "react";
import * as m from "motion/react-m";
import { pressSpring } from "@/lib/motion";
import { useRouter } from "next/navigation";
import { useSearchHistoryStore } from "@/store/useSearchHistoryStore";
import { pushBrowseRoute } from "@/store/useBrowseScrollStore";
import { MaterialSymbolsSearchRounded, MaterialSymbolsCloseRounded, MaterialSymbolsHistoryRounded } from "@/components/icons";

export function SearchBox({ initialValue = "", onSearch, placeholder = "搜索电影、电视剧、短剧", compact = false }) {
  const router = useRouter();
  const [inputValue, setInputValue] = useState(initialValue);
  const [showHistory, setShowHistory] = useState(false);
  const [validationError, setValidationError] = useState("");
  const searchContainerRef = useRef(null);
  const errorId = useId();

  const searchHistory = useSearchHistoryStore((state) => state.searchHistory);
  const addToHistory = useSearchHistoryStore((state) => state.addToHistory);
  const removeFromHistory = useSearchHistoryStore((state) => state.removeFromHistory);
  const clearHistory = useSearchHistoryStore((state) => state.clearHistory);

  useLayoutEffect(() => () => setShowHistory(false), []);

  // 监听外部点击与新焦点，不在 blur 时卸载按钮，避免 Safari 丢失内部点击。
  useEffect(() => {
    function handleClickOutside(event) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target)) {
        setShowHistory(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("focusin", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("focusin", handleClickOutside);
    };
  }, []);

  const handleSearch = (e) => {
    e.preventDefault();
    const trimmedValue = inputValue.trim();
    if (!trimmedValue) {
      setValidationError("请输入影片名称");
      setShowHistory(false);
      return;
    }

    setValidationError("");
    addToHistory(trimmedValue);
    setShowHistory(false);

    if (onSearch) {
      onSearch(trimmedValue);
    } else {
      pushBrowseRoute(router, `/search?q=${encodeURIComponent(trimmedValue)}`);
    }
  };

  const handleInputChange = (e) => {
    const nextValue = e.target.value;
    setInputValue(nextValue);
    if (nextValue.trim()) {
      setValidationError("");
    }
  };

  const handleHistoryItemClick = (item) => {
    const trimmed = String(item || "").trim();
    if (!trimmed) return;
    setInputValue(trimmed);
    setValidationError("");
    setShowHistory(false);
    addToHistory(trimmed);

    if (onSearch) {
      onSearch(trimmed);
    } else {
      pushBrowseRoute(router, `/search?q=${encodeURIComponent(trimmed)}`);
    }
  };

  const handleClearInput = () => {
    setInputValue("");
    setValidationError("");
  };

  return (
    <div
      ref={searchContainerRef}
      className="w-full relative z-40"
      onKeyDown={(e) => { if (e.key === "Escape") setShowHistory(false); }}
    >
      <form role="search" aria-label={compact ? "导航搜索" : "影视搜索"} onSubmit={handleSearch} className={`w-full relative flex items-center gap-1 rounded-xl border bg-surface-light p-1 transition-[border-color,box-shadow] hover:border-[#d6d2c7] focus-within:border-primary-dark focus-within:ring-3 focus-within:ring-primary-dark/20 ${validationError ? "border-danger" : "border-line"}`}>
        <div className="absolute inset-y-0 left-3.5 flex items-center pointer-events-none text-muted">
          <MaterialSymbolsSearchRounded className="text-xl" aria-hidden="true" />
        </div>
        <input
          className={`w-full min-w-0 h-11 flex-1 bg-transparent pl-10 pr-1 text-ink placeholder:text-muted text-base outline-none ${compact ? "text-sm" : ""}`}
          placeholder={placeholder}
          type="search"
          enterKeyHint="search"
          aria-label="搜索影视"
          aria-invalid={validationError ? "true" : undefined}
          aria-describedby={validationError ? errorId : undefined}
          autoComplete="off"
          value={inputValue}
          onChange={handleInputChange}
          onClick={() => setShowHistory(true)}
          onFocus={() => setShowHistory(true)}
        />
        {inputValue && (
          <button type="button" onClick={handleClearInput} aria-label="清空输入" className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-active hover:text-ink transition-colors btn-press">
            <MaterialSymbolsCloseRounded className="text-xl" aria-hidden="true" />
          </button>
        )}
        <m.button type="submit" aria-label="搜索" whileTap={{ scale: 0.97 }} transition={pressSpring} className={`flex h-11 shrink-0 items-center justify-center rounded-lg px-3 text-sm font-semibold transition-colors cursor-pointer ${compact ? "bg-primary-soft text-primary-dark hover:bg-primary/25" : "bg-primary text-ink hover:bg-primary-hover sm:px-4"}`}>
          搜索
        </m.button>
      </form>
      {validationError && (
        <p
          id={errorId}
          role="alert"
          className={
            compact
              ? "absolute top-full left-0 mt-1.5 z-[60] rounded-lg border border-danger/30 bg-surface-light px-2.5 py-1.5 text-xs font-medium text-danger shadow-lg whitespace-nowrap"
              : "mt-1.5 px-1 text-xs font-medium text-danger"
          }
        >
          {validationError}
        </p>
      )}

      {/* Search History Dropdown */}
      {showHistory && searchHistory.length > 0 && (
        <div
          role="region"
          aria-label="搜索历史"
          onMouseDown={(e) => e.preventDefault()}
          className="glass-panel absolute top-full left-0 right-0 mt-2 rounded-2xl overflow-hidden z-[60]"
        >
          <div className="flex items-center justify-between px-4 py-2 border-b border-line">
            <div className="flex items-center gap-2 text-muted text-sm">
              <MaterialSymbolsHistoryRounded className="text-[18px]" aria-hidden="true" />
              <span className="font-medium">搜索历史</span>
            </div>
            <button type="button" onClick={clearHistory} className="rounded-lg px-2 min-h-11 text-xs font-medium text-muted hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer btn-press">
              清除全部
            </button>
          </div>
          <div className="relative max-h-80 overflow-y-auto overscroll-contain p-1.5 custom-scrollbar">
            {searchHistory.map((item) => (
              <div key={item} className="flex items-center gap-1 rounded-xl hover:bg-surface-active transition-colors">
                <button type="button" className="flex min-h-11 items-center gap-3 flex-1 min-w-0 px-3 text-left rounded-lg cursor-pointer" onClick={() => handleHistoryItemClick(item)}>
                  <MaterialSymbolsSearchRounded className="text-[18px] text-muted shrink-0" aria-hidden="true" />
                  <span className="text-ink truncate">{item}</span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFromHistory(item);
                  }}
                  type="button"
                  aria-label={`删除搜索记录 ${item}`}
                  className="flex size-11 shrink-0 items-center justify-center hover:bg-line rounded-lg text-muted hover:text-ink transition-colors btn-press cursor-pointer"
                >
                  <MaterialSymbolsCloseRounded className="text-[18px]" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
