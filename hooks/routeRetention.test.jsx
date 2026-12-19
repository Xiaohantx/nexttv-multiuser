import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Activity, act, useState } from "react";
import { createPortal } from "react-dom";
import { Window } from "happy-dom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext, PathParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { useSearchParams } from "next/navigation";
import { useRetainedRoute } from "./useRetainedRoute";
import { useActivityPortal } from "./useActivityPortal";

let testWindow;
let createRoot;
let SearchContent;
let SourceBrowsePage;
let Settings;
let MotionProvider;
let useVideoData;
let settingsStore;
let authStore;
let historyStore;
let scrollStore;
let originalSettings;
let originalAuth;
let originalHistory;
let originalGlobals;
let originalAnimate;
let container;
let root;
let requests;
const originalFetch = globalThis.fetch;
const sources = [
  { id: "one", key: "one", name: "Source One", url: "https://cms.test/one", enabled: true },
  { id: "two", key: "two", name: "Source Two", url: "https://cms.test/two", enabled: true },
];
const fixture = {
  pagecount: 4,
  total: 120,
  class: [{ type_id: "2", type_name: "Action" }],
  list: [{
    vod_id: "7", vod_name: "Film", vod_pic: "/poster.png", vod_year: "2026",
    vod_remarks: "HD", type_name: "movie", vod_content: "A film.",
    vod_play_from: "test", vod_play_url: "Episode$https://example.test/video.m3u8",
  }],
};
const router = {
  push: () => {}, replace: () => {}, prefetch: () => {}, refresh: () => {},
  back: () => {}, forward: () => {}, bfcacheId: "activity-test",
};

beforeAll(async () => {
  testWindow = new Window({ url: "https://nexttv.test/search?q=film&source=two&page=3" });
  // Happy DOM is not a compositor; exercise Motion's JS fallback, not partial WAAPI.
  originalAnimate = Object.getOwnPropertyDescriptor(testWindow.Element.prototype, "animate");
  delete testWindow.Element.prototype.animate;
  const globals = {
    window: testWindow, document: testWindow.document, navigator: testWindow.navigator,
    HTMLElement: testWindow.HTMLElement, HTMLIFrameElement: testWindow.HTMLIFrameElement,
    HTMLInputElement: testWindow.HTMLInputElement, SVGElement: testWindow.SVGElement,
    Element: testWindow.Element, Node: testWindow.Node, Event: testWindow.Event,
    MouseEvent: testWindow.MouseEvent, MutationObserver: testWindow.MutationObserver,
    ResizeObserver: testWindow.ResizeObserver, localStorage: testWindow.localStorage,
    sessionStorage: testWindow.sessionStorage, getComputedStyle: testWindow.getComputedStyle.bind(testWindow),
    requestAnimationFrame: testWindow.requestAnimationFrame.bind(testWindow),
    cancelAnimationFrame: testWindow.cancelAnimationFrame.bind(testWindow),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  originalGlobals = Object.fromEntries(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ default: SearchContent } = await import("../components/SearchContent"));
  ({ default: SourceBrowsePage } = await import("../app/(app)/source-browse/page"));
  ({ default: Settings } = await import("../app/(app)/settings/page"));
  ({ MotionProvider } = await import("../components/MotionProvider"));
  ({ useVideoData } = await import("./useVideoData"));
  ({ useSettingsStore: settingsStore } = await import("../store/useSettingsStore"));
  ({ useAuthStore: authStore } = await import("../store/useAuthStore"));
  ({ usePlayHistoryStore: historyStore } = await import("../store/usePlayHistoryStore"));
  ({ useBrowseScrollStore: scrollStore } = await import("../store/useBrowseScrollStore"));
  originalSettings = settingsStore.getState();
  originalAuth = authStore.getState();
  originalHistory = historyStore.getState();
});

beforeEach(() => {
  testWindow.history.replaceState(null, "", "https://nexttv.test/search?q=film&source=two&page=3");
  settingsStore.setState({
    videoSources: sources,
    danmakuSources: [{ id: "danmaku", name: "测试弹幕源", url: "https://danmaku.test" }],
  });
  authStore.setState({
    siteConfig: { allowUserCustomSources: true },
  });
  historyStore.setState({ playHistory: [] });
  scrollStore.setState({ entries: {} });
  requests = mock(() => Promise.resolve(new Response(JSON.stringify(fixture), {
    headers: { "Content-Type": "application/json" },
  })));
  globalThis.fetch = requests;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  globalThis.fetch = originalFetch;
  mock.restore();
});

afterAll(async () => {
  settingsStore.setState(originalSettings);
  authStore.setState({ siteConfig: originalAuth.siteConfig });
  historyStore.setState(originalHistory);
  await testWindow.happyDOM.abort();
  if (originalAnimate) Object.defineProperty(testWindow.Element.prototype, "animate", originalAnimate);
  for (const [name, descriptor] of Object.entries(originalGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

function Harness({ Component, url, hidden, params }) {
  const location = new URL(url, "https://nexttv.test");
  return (
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={location.pathname}>
        <SearchParamsContext.Provider value={location.searchParams}>
          <PathParamsContext.Provider value={params}>
            <Activity mode={hidden ? "hidden" : "visible"}>
              <MotionProvider><Component /></MotionProvider>
            </Activity>
          </PathParamsContext.Provider>
        </SearchParamsContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>
  );
}

async function renderRoute(Component, url, hidden = false, params = {}) {
  window.history.replaceState(window.history.state, "", url);
  await act(async () => {
    root.render(<Harness Component={Component} url={url} hidden={hidden} params={params} />);
  });
}

function holdSearchResponses() {
  const pending = [];
  globalThis.fetch = (url, { signal } = {}) => {
    if (!String(url).startsWith("/api/search?")) return Promise.resolve(new Response(null, { status: 404 }));
    const apiUrl = new URL(new URL(url, "https://nexttv.test").searchParams.get("apiUrl"));
    return new Promise((resolve) => {
      pending.push({
        query: apiUrl.searchParams.get("wd"), key: apiUrl.pathname.slice(1), signal,
        finish(title, options = {}) {
          const { list, status, ...rest } = options;
          if (status && status >= 400) {
            resolve(new Response(JSON.stringify({ error: "failed" }), {
              status,
              headers: { "Content-Type": "application/json" },
            }));
            return;
          }
          resolve(Response.json({
            ...fixture,
            ...(Array.isArray(list) ? { list } : { list: [{ ...fixture.list[0], vod_name: title, ...rest }] }),
          }));
        },
      });
    });
  };
  return pending;
}

function visibleSearchCards() {
  return [...container.querySelectorAll('a[href^="/play/"]')];
}

function VideoDataProbe() {
  const { params, searchParams } = useRetainedRoute();
  const [episode, setEpisode] = useState(0);
  const { videoDetail, loading } = useVideoData(params.id, searchParams.get("source"), setEpisode);
  return loading ? <p data-loading>Loading</p> : <article data-detail>{videoDetail?.title}:{episode}</article>;
}

function PortalProbe() {
  const portal = useActivityPortal();
  return portal ? createPortal(<div role="dialog">Open dialog</div>, portal) : null;
}

function UnprotectedRouteProbe() {
  const query = useSearchParams().get("q") || "empty";
  return <article key={query} data-unprotected>{query}</article>;
}

describe("设置表单弹窗防误触", () => {
  for (const type of ["视频", "弹幕"]) {
    for (const editing of [false, true]) {
      const title = `${editing ? "编辑" : "添加"}${type}源`;
      test(`${title}忽略遮罩点击和向外拖动，保留表单与明确关闭操作`, async () => {
        if (type === "弹幕" && !editing) settingsStore.setState({ danmakuSources: [] });
        await renderRoute(Settings, "/settings");
        if (type === "弹幕") {
          const tab = container.querySelector('button[aria-controls="settings-danmaku"]');
          await act(async () => tab.click());
        }
        const trigger = container.querySelector(`button[aria-label${editing ? "^" : ""}="${title}"]`);
        await act(async () => trigger.click());
        const dialog = document.querySelector('[role="dialog"]');
        const overlay = dialog.parentElement;
        const input = dialog.querySelector("input");
        const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        await act(async () => {
          valueSetter.call(input, "未保存的修改");
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          overlay.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          overlay.click();
          overlay.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
          overlay.click();
        });
        expect(document.querySelector('[role="dialog"]')).toBe(dialog);
        expect(overlay.hasAttribute("inert")).toBe(false);
        expect(input.value).toBe("未保存的修改");
        await act(async () => {
          if (editing) {
            document.dispatchEvent(new testWindow.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          } else {
            dialog.querySelector(`button[aria-label="关闭${title}"]`).click();
          }
        });
        expect(!dialog.isConnected || overlay.hasAttribute("inert")).toBe(true);
      });
    }
  }
});

describe("real React Activity route retention", () => {
  test("the control case really re-renders hidden children with the global URL", async () => {
    await renderRoute(UnprotectedRouteProbe, "/search?q=film");
    const original = container.querySelector("[data-unprotected]");
    await renderRoute(UnprotectedRouteProbe, "/play/7?source=two", true, { id: "7" });
    expect(original.isConnected).toBe(false);
    expect(container.querySelector("[data-unprotected]").textContent).toBe("empty");
  });

  test("search keeps the exact card DOM and does not refetch when the global URL becomes /play", async () => {
    const href = "/search?q=film&source=two&page=3";
    await renderRoute(SearchContent, href);
    const cardLink = document.querySelector('a[href^="/play/"]');
    expect(cardLink).not.toBeNull();
    const searchInput = container.querySelector('input[type="search"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(testWindow.HTMLInputElement.prototype, "value").set;
      setter.call(searchInput, "unsent draft");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const count = requests.mock.calls.length;
    await renderRoute(SearchContent, "/play/7?source=one", true, { id: "7" });
    expect(cardLink.isConnected).toBe(true);
    expect(container.querySelector('a[href^="/play/"]')).toBe(cardLink);
    await renderRoute(SearchContent, href);
    expect(container.querySelector('a[href^="/play/"]')).toBe(cardLink);
    expect(searchInput.value).toBe("unsent draft");
    expect(container.querySelector('[aria-current="page"]').textContent).toBe("3");
    expect(requests.mock.calls.length).toBe(count);
  });

  test("an older hidden search is not overwritten by another search route's query", async () => {
    const href = "/search?q=film&source=two&page=3";
    await renderRoute(SearchContent, href);
    const cardLink = container.querySelector('a[href^="/play/"]');
    const count = requests.mock.calls.length;
    await renderRoute(SearchContent, "/play/7?source=two", true, { id: "7" });
    await renderRoute(SearchContent, "/search?q=other&source=one&page=1", true);
    expect(cardLink.isConnected).toBe(true);
    expect(container.querySelector('a[href^="/play/"]')).toBe(cardLink);
    await renderRoute(SearchContent, href);
    expect(requests.mock.calls.length).toBe(count);
  });

  test("shows the first matching card before slower sources and appends without moving it", async () => {
    const pending = holdSearchResponses();
    await renderRoute(SearchContent, "/search?q=film&type=movie");
    expect(pending).toHaveLength(2);
    await act(async () => pending[1].finish("Fast film", { type_name: "电影" }));
    const [firstCard] = visibleSearchCards();
    expect(firstCard.textContent).toBe("Fast film");
    expect(container.textContent).toContain("已完成 1/2 个源");
    expect(container.querySelector('[aria-current="page"]')).toBeNull();

    await act(async () => pending[0].finish("Slow film", { type_name: "电影" }));
    expect(visibleSearchCards()[0]).toBe(firstCard);
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["Fast film", "Slow film"]);
    expect(container.querySelector('[aria-current="page"]').textContent).toBe("1");
  });

  test("keeps searching when early sources do not match the selected media type", async () => {
    const pending = holdSearchResponses();
    await renderRoute(SearchContent, "/search?q=film&type=movie");
    await act(async () => pending[0].finish("TV show", { type_name: "电视剧" }));
    expect(visibleSearchCards()).toHaveLength(0);
    expect(container.querySelector('[aria-label="正在搜索影片"]')).not.toBeNull();
    expect(container.textContent).not.toContain("当前分类暂无匹配影片");

    await act(async () => pending[1].finish("Matching film", { type_name: "电影" }));
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["Matching film"]);
  });

  test("ends loading at aggregate timeout when only non-matching results returned and other sources hang", async () => {
    function ShortTimeoutSearch() {
      return <SearchContent searchTimeoutMs={30} />;
    }
    const pending = holdSearchResponses();
    await renderRoute(ShortTimeoutSearch, "/search?q=film&type=movie");
    await act(async () => pending[0].finish("TV show", { type_name: "电视剧" }));
    expect(container.querySelector('[aria-label="正在搜索影片"]')).not.toBeNull();
    expect(container.textContent).toContain("正在搜索…");

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(container.textContent).not.toContain("正在搜索…");
    expect(container.querySelector('[aria-label="正在搜索影片"]')).toBeNull();
    expect(container.textContent).toContain("当前分类暂无匹配影片，试试其他类型或视频源。");
    expect(container.textContent).not.toContain("搜索失败，请重试");
    expect(pending[1].signal.aborted).toBe(true);
    expect(visibleSearchCards()).toHaveLength(0);
  });

  test("discards late search responses after the keyword changes", async () => {    const pending = holdSearchResponses();
    await renderRoute(SearchContent, "/search?q=film");
    await act(async () => pending[0].finish("Old first"));
    expect(visibleSearchCards()[0].textContent).toBe("Old first");

    await renderRoute(SearchContent, "/search?q=other");
    expect(pending[1].signal.aborted).toBe(true);
    expect(visibleSearchCards()).toHaveLength(0);
    expect(pending[2].query).toBe("other");
    await act(async () => {
      pending[1].finish("Old late");
      pending[2].finish("New result");
    });
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["New result"]);
  });

  test("entering search from playback with a new ?q= searches the new keyword instead of reusing retained results", async () => {
    const pending = holdSearchResponses();
    await renderRoute(SearchContent, "/search?q=old");
    await act(async () => pending[0].finish("Old result"));
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["Old result"]);

    await renderRoute(SearchContent, "/play/7?source=two", true, { id: "7" });
    const before = pending.length;
    await renderRoute(SearchContent, "/search?q=new%20title");
    expect(container.querySelector('input[type="search"]').value).toBe("new title");
    expect(pending.slice(before).map((item) => item.query)).toEqual(["new title", "new title"]);
    expect(visibleSearchCards()).toHaveLength(0);

    await act(async () => {
      pending[before].finish("New result one");
      pending[before + 1].finish("New result two");
    });
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["New result one", "New result two"]);
  });

  test("shows the exact no-result copy and keeps the searched keyword", async () => {
    const pending = holdSearchResponses();
    await renderRoute(SearchContent, "/search?q=missing");
    expect(container.textContent).toContain("正在搜索…");
    await act(async () => {
      pending[0].finish("", { list: [] });
      pending[1].finish("", { list: [] });
    });
    expect(container.textContent).toContain("未找到相关影片，试试其他关键词");
    expect(container.querySelector('input[type="search"]').value).toBe("missing");
    expect(container.textContent).not.toContain("搜索失败，请重试");
  });

  test("shows the exact failure copy and retries with the same keyword", async () => {
    const pending = holdSearchResponses();
    await renderRoute(SearchContent, "/search?q=retry-me");
    await act(async () => {
      pending[0].finish("", { status: 500 });
      pending[1].finish("", { status: 500 });
    });
    expect(container.textContent).toContain("搜索失败，请重试");
    const retryButton = [...container.querySelectorAll("button")].find((btn) => btn.textContent.trim() === "重试");
    expect(retryButton).toBeDefined();

    const before = pending.length;
    await act(async () => {
      retryButton.click();
    });
    expect(pending.slice(before).map((item) => item.query)).toEqual(["retry-me", "retry-me"]);
    await act(async () => {
      pending[before].finish("Retried result one");
      pending[before + 1].finish("Retried result two");
    });
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["Retried result one", "Retried result two"]);
    expect(container.textContent).not.toContain("搜索失败，请重试");
  });

  test("keeps streamed results when a later source fails", async () => {
    const pending = holdSearchResponses();
    await renderRoute(SearchContent, "/search?q=film");
    await act(async () => pending[0].finish("Available film"));
    const [firstCard] = visibleSearchCards();
    expect(firstCard.textContent).toBe("Available film");

    await act(async () => pending[1].finish("", { status: 500 }));
    expect(visibleSearchCards()[0]).toBe(firstCard);
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["Available film"]);
    expect(container.textContent).not.toContain("搜索失败，请重试");
  });

  test("falls back to failure after the aggregate timeout without results and aborts pending sources", async () => {
    function ShortTimeoutSearch() {
      return <SearchContent searchTimeoutMs={30} />;
    }
    const pending = holdSearchResponses();
    await renderRoute(ShortTimeoutSearch, "/search?q=slow");
    expect(container.textContent).toContain("正在搜索…");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(container.textContent).toContain("搜索失败，请重试");
    expect(pending.every((item) => item.signal.aborted)).toBe(true);
    const retryButton = [...container.querySelectorAll("button")].find((btn) => btn.textContent.trim() === "重试");
    expect(retryButton).toBeDefined();

    await act(async () => pending.forEach((item) => item.finish("Late result")));
    expect(container.textContent).toContain("搜索失败，请重试");
    expect(visibleSearchCards()).toHaveLength(0);
  });

  test("returning from playback keeps partial result DOM and resumes unfinished sources", async () => {
    const pending = holdSearchResponses();
    const href = "/search?q=film";
    await renderRoute(SearchContent, href);
    await act(async () => pending[1].finish("Fast film"));
    const [firstCard] = visibleSearchCards();

    await renderRoute(SearchContent, "/play/7?source=two", true, { id: "7" });
    expect(pending[0].signal.aborted).toBe(true);
    expect(visibleSearchCards()[0]).toBe(firstCard);
    await renderRoute(SearchContent, href);
    expect(visibleSearchCards()[0]).toBe(firstCard);
    expect(pending.map((item) => item.key)).toEqual(["one", "two", "one"]);
    await act(async () => {
      pending[0].finish("Aborted response");
      pending[2].finish("Resumed response");
    });
    expect(visibleSearchCards()[0]).toBe(firstCard);
    expect(visibleSearchCards().map((card) => card.textContent)).toEqual(["Fast film", "Resumed response"]);
  });

  test("source browsing keeps its selected source, category, page and card DOM while hidden", async () => {
    const href = "/source-browse?source=two&category=2&page=3";
    await renderRoute(SourceBrowsePage, href);
    const cardLink = container.querySelector('a[href^="/play/"]');
    expect(cardLink).not.toBeNull();
    const count = requests.mock.calls.length;
    await renderRoute(SourceBrowsePage, "/play/7?source=one", true, { id: "7" });
    expect(cardLink.isConnected).toBe(true);
    expect(container.querySelector('[role="combobox"]').textContent).toContain("Source Two");
    expect(container.querySelector('[aria-current="page"]').textContent).toBe("3");
    await renderRoute(SourceBrowsePage, href);
    expect(container.querySelector('a[href^="/play/"]')).toBe(cardLink);
    expect(requests.mock.calls.length).toBe(count);
  });

  test("a visible query change still loads the new page", async () => {
    await renderRoute(SearchContent, "/search?q=film&source=two&page=3");
    const count = requests.mock.calls.length;
    await renderRoute(SearchContent, "/search?q=film&source=two&page=4");
    expect(requests.mock.calls.length).toBe(count + 1);
    expect(container.querySelector('[aria-current="page"]').textContent).toBe("4");
  });

  test("same-page navbar/footer links cannot discard a list's history ID", async () => {
    await renderRoute(SourceBrowsePage, "/source-browse");
    const entry = window.history.state.__nexttvBrowseEntry;
    expect(entry).toBeDefined();
    const link = document.createElement("a");
    link.href = "/source-browse";
    link.addEventListener("click", (event) => {
      if (!event.defaultPrevented) window.history.replaceState({ __NA: true }, "", link.href);
    });
    container.appendChild(link);
    await act(async () => {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });
    expect(window.history.state.__nexttvBrowseEntry).toEqual(entry);
  });

  test("playback details remain loaded across hide/reveal without another fetch or spinner", async () => {
    const href = "/play/7?source=two";
    await renderRoute(VideoDataProbe, href, false, { id: "7" });
    const detail = container.querySelector("[data-detail]");
    expect(detail?.textContent).toBe("Film:0");
    const count = requests.mock.calls.length;
    await renderRoute(VideoDataProbe, "/search?q=other&source=one", true);
    expect(detail.isConnected).toBe(true);
    await renderRoute(VideoDataProbe, href, false, { id: "7" });
    expect(container.querySelector("[data-detail]")).toBe(detail);
    expect(container.querySelector("[data-loading]")).toBeNull();
    expect(requests.mock.calls.length).toBe(count);
  });

  test("body portals are detached synchronously on hide and do not accumulate on reveal", async () => {
    const href = "/source-browse?source=two";
    for (let index = 0; index < 3; index++) {
      await renderRoute(PortalProbe, href);
      expect(document.querySelectorAll("[data-activity-portal]")).toHaveLength(1);
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      await renderRoute(PortalProbe, "/play/7?source=two", true, { id: "7" });
      expect(document.querySelectorAll("[data-activity-portal]")).toHaveLength(0);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
  });
});
