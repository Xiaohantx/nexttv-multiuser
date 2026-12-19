import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext, PathParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

let testWindow;
let createRoot;
let PlayPage;
let MotionProvider;
let settingsStore;
let historyStore;
let getPlaybackRecoveryActions;
let originalGlobals;
let originalAnimate;
let originalSettings;
let originalHistory;
let container;
let root;
let requests;
const originalFetch = globalThis.fetch;

const twoSources = [
  { id: "one", key: "one", name: "Source One", url: "https://cms.test/one", enabled: true },
  { id: "two", key: "two", name: "Source Two", url: "https://cms.test/two", enabled: true },
];

function detailPayload(overrides = {}) {
  return {
    list: [{
      vod_id: "7",
      vod_name: "Film Title",
      vod_pic: "",
      vod_year: "2026",
      vod_remarks: "HD",
      type_name: "电影",
      vod_content: "A film.",
      vod_play_from: "test",
      vod_play_url: "正片$https://example.test/video.m3u8",
      vod_douban_id: 0,
      vod_actor: "",
      ...overrides,
    }],
  };
}

const router = {
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  refresh: () => {},
  back: () => {},
  forward: () => {},
};

beforeAll(async () => {
  testWindow = new Window({ url: "https://nexttv.test/play/7?source=two" });
  originalAnimate = Object.getOwnPropertyDescriptor(testWindow.Element.prototype, "animate");
  delete testWindow.Element.prototype.animate;
  const globals = {
    window: testWindow,
    document: testWindow.document,
    navigator: testWindow.navigator,
    HTMLElement: testWindow.HTMLElement,
    HTMLIFrameElement: testWindow.HTMLIFrameElement,
    HTMLInputElement: testWindow.HTMLInputElement,
    HTMLVideoElement: testWindow.HTMLVideoElement,
    SVGElement: testWindow.SVGElement,
    Element: testWindow.Element,
    Node: testWindow.Node,
    Event: testWindow.Event,
    MouseEvent: testWindow.MouseEvent,
    FocusEvent: testWindow.FocusEvent,
    MutationObserver: testWindow.MutationObserver,
    ResizeObserver: testWindow.ResizeObserver,
    localStorage: testWindow.localStorage,
    sessionStorage: testWindow.sessionStorage,
    getComputedStyle: testWindow.getComputedStyle.bind(testWindow),
    requestAnimationFrame: testWindow.requestAnimationFrame.bind(testWindow),
    cancelAnimationFrame: testWindow.cancelAnimationFrame.bind(testWindow),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  originalGlobals = Object.fromEntries(
    Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ default: PlayPage } = await import("../app/(app)/play/[id]/page"));
  ({ MotionProvider } = await import("./MotionProvider"));
  ({ useSettingsStore: settingsStore } = await import("../store/useSettingsStore"));
  ({ usePlayHistoryStore: historyStore } = await import("../store/usePlayHistoryStore"));
  ({ getPlaybackRecoveryActions } = await import("../lib/playRecovery"));
  originalSettings = settingsStore.getState();
  originalHistory = historyStore.getState();
});

beforeEach(() => {
  spyOn(console, "log").mockImplementation(() => {});
  spyOn(console, "error").mockImplementation(() => {});
  spyOn(console, "warn").mockImplementation(() => {});
  settingsStore.setState({
    videoSources: twoSources,
    danmakuSources: [],
  });
  historyStore.setState({ playHistory: [] });
  requests = mock(() => Promise.resolve(Response.json(detailPayload())));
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
  historyStore.setState(originalHistory);
  await testWindow.happyDOM.abort();
  if (originalAnimate) {
    Object.defineProperty(testWindow.Element.prototype, "animate", originalAnimate);
  }
  for (const [name, descriptor] of Object.entries(originalGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPlay({ id = "7", source = "two" } = {}) {
  const pathname = `/play/${id}`;
  const searchParams = new URLSearchParams(`source=${source}`);
  await act(async () => {
    root.render(
      <AppRouterContext.Provider value={router}>
        <PathnameContext.Provider value={pathname}>
          <SearchParamsContext.Provider value={searchParams}>
            <PathParamsContext.Provider value={{ id }}>
              <MotionProvider>
                <PlayPage />
              </MotionProvider>
            </PathParamsContext.Provider>
          </SearchParamsContext.Provider>
        </PathnameContext.Provider>
      </AppRouterContext.Provider>,
    );
  });
}

function findLink(label, href) {
  return [...container.querySelectorAll("a")].find(
    (link) => link.textContent.includes(label) && (href === undefined || link.getAttribute("href") === href),
  );
}

describe("play page recovery entries and empty episodes", () => {
  test("getPlaybackRecoveryActions returns the exact recovery targets for each branch", () => {
    expect(getPlaybackRecoveryActions({ title: "  Film Title  ", enabledSourceCount: 2 })).toEqual([
      { key: "other-sources", label: "搜索其他来源", href: `/search?q=${encodeURIComponent("Film Title")}` },
    ]);
    expect(getPlaybackRecoveryActions({ title: "   ", enabledSourceCount: 3 })).toEqual([
      { key: "research", label: "重新搜索", href: "/search" },
    ]);
    expect(getPlaybackRecoveryActions({ title: undefined, enabledSourceCount: 2 })).toEqual([
      { key: "research", label: "重新搜索", href: "/search" },
    ]);
    expect(getPlaybackRecoveryActions({ title: "Film", enabledSourceCount: 1 })).toEqual([]);
    expect(getPlaybackRecoveryActions({ title: "Film", enabledSourceCount: 0 })).toEqual([]);
  });

  test("shows the loading copy while playback details are pending", async () => {
    let resolveRequest;
    globalThis.fetch = () => new Promise((resolve) => {
      resolveRequest = () => resolve(Response.json(detailPayload({ vod_play_url: "" })));
    });
    await renderPlay();
    expect(container.textContent).toContain("正在加载播放信息…");
    await act(async () => {
      resolveRequest();
    });
    await flush();
    expect(container.textContent).toContain("暂无可播放集数");
  });

  test("shows the empty episode copy with search and home entries", async () => {
    globalThis.fetch = mock(() => Promise.resolve(Response.json(detailPayload({ vod_play_url: "" }))));
    await renderPlay();
    await flush();
    expect(container.textContent).toContain("Film Title");
    expect(container.textContent).toContain("暂无可播放集数");
    expect(findLink("返回搜索结果", "/search")).toBeDefined();
    expect(findLink("返回首页", "/")).toBeDefined();
    expect(container.textContent).not.toContain("播放失败，请重试");
  });

  test("shows the unified failure copy with retry and research entry when the title is missing", async () => {
    globalThis.fetch = mock(() => Promise.resolve(new Response(null, { status: 500 })));
    await renderPlay();
    await flush();
    expect(container.textContent).toContain("播放失败，请重试");
    const retryButton = [...container.querySelectorAll("button")].find((btn) => btn.textContent.trim() === "重试");
    expect(retryButton).toBeDefined();
    expect(findLink("重新搜索", "/search")).toBeDefined();
    expect(findLink("返回首页", "/")).toBeDefined();
    expect(findLink("搜索其他来源")).toBeUndefined();
  });

  test("retry reloads playback details after a load failure", async () => {
    let attempts = 0;
    globalThis.fetch = mock(() => {
      attempts += 1;
      if (attempts === 1) return Promise.resolve(new Response(null, { status: 500 }));
      return Promise.resolve(Response.json(detailPayload({ vod_play_url: "" })));
    });
    await renderPlay();
    await flush();
    expect(container.textContent).toContain("播放失败，请重试");
    const retryButton = [...container.querySelectorAll("button")].find((btn) => btn.textContent.trim() === "重试");
    await act(async () => {
      retryButton.click();
    });
    await flush();
    expect(attempts).toBe(2);
    expect(container.textContent).toContain("暂无可播放集数");
    expect(container.textContent).not.toContain("播放失败，请重试");
  });

  test("retry from a playback failure refetches playback details and requests update", async () => {
    let attempts = 0;
    globalThis.fetch = mock(() => {
      attempts += 1;
      return Promise.resolve(Response.json(detailPayload()));
    });
    await renderPlay();
    await flush();
    expect(container.textContent).toContain("播放失败，请重试");
    expect(attempts).toBe(1);
    const retryButton = [...container.querySelectorAll("button")].find((btn) => btn.textContent.trim() === "重试");
    expect(retryButton).toBeDefined();
    await act(async () => {
      retryButton.click();
    });
    await flush();
    expect(attempts).toBe(2);
  });

  test("offers search other sources for a titled video when multiple sources are enabled", async () => {
    await renderPlay();
    await flush();
    expect(container.textContent).toContain("播放失败，请重试");
    expect(findLink("搜索其他来源", `/search?q=${encodeURIComponent("Film Title")}`)).toBeDefined();
    expect(findLink("重新搜索")).toBeUndefined();
    expect([...container.querySelectorAll("button")].some((btn) => btn.textContent.trim() === "重试")).toBe(true);
  });

  test("keeps only retry and home entries for a titled video with a single enabled source", async () => {
    settingsStore.setState({
      videoSources: [{ id: "two", key: "two", name: "Source Two", url: "https://cms.test/two", enabled: true }],
    });
    await renderPlay();
    await flush();
    expect(container.textContent).toContain("播放失败，请重试");
    expect(findLink("搜索其他来源")).toBeUndefined();
    expect(findLink("重新搜索")).toBeUndefined();
    expect([...container.querySelectorAll("button")].some((btn) => btn.textContent.trim() === "重试")).toBe(true);
    expect(findLink("返回首页", "/")).toBeDefined();
  });
});
