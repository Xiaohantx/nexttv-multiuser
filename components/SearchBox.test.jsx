import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

let testWindow;
let createRoot;
let SearchBox;
let SearchContent;
let MotionProvider;
let searchHistoryStore;
let settingsStore;
let originalGlobals;
let originalAnimate;
let originalHistory;
let originalSettings;
let container;
let root;
let requests;
const originalFetch = globalThis.fetch;

const sources = [
  { id: "one", key: "one", name: "Source One", url: "https://cms.test/one", enabled: true },
  { id: "two", key: "two", name: "Source Two", url: "https://cms.test/two", enabled: true },
];

const fixture = {
  pagecount: 1,
  total: 1,
  list: [{
    vod_id: "7",
    vod_name: "Film",
    vod_pic: "/poster.png",
    vod_year: "2026",
    vod_remarks: "HD",
    type_name: "movie",
    vod_content: "A film.",
    vod_play_from: "test",
    vod_play_url: "Episode$https://example.test/video.m3u8",
  }],
};

const router = {
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  refresh: () => {},
  back: () => {},
  forward: () => {},
  bfcacheId: "searchbox-test",
};

beforeAll(async () => {
  testWindow = new Window({ url: "https://nexttv.test/search?q=film" });
  originalAnimate = Object.getOwnPropertyDescriptor(testWindow.Element.prototype, "animate");
  delete testWindow.Element.prototype.animate;
  const globals = {
    window: testWindow,
    document: testWindow.document,
    navigator: testWindow.navigator,
    HTMLElement: testWindow.HTMLElement,
    HTMLIFrameElement: testWindow.HTMLIFrameElement,
    HTMLInputElement: testWindow.HTMLInputElement,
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
  ({ SearchBox } = await import("./SearchBox"));
  ({ default: SearchContent } = await import("./SearchContent"));
  ({ MotionProvider } = await import("./MotionProvider"));
  ({ useSearchHistoryStore: searchHistoryStore } = await import("../store/useSearchHistoryStore"));
  ({ useSettingsStore: settingsStore } = await import("../store/useSettingsStore"));
  originalHistory = searchHistoryStore.getState();
  originalSettings = settingsStore.getState();
});

beforeEach(() => {
  testWindow.history.replaceState(null, "", "https://nexttv.test/search?q=film");
  searchHistoryStore.setState({ searchHistory: ["狂飙", "漫长的季节"] });
  settingsStore.setState({ videoSources: sources });
  requests = mock(() =>
    Promise.resolve(
      new Response(JSON.stringify(fixture), {
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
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
  searchHistoryStore.setState(originalHistory);
  settingsStore.setState(originalSettings);
  await testWindow.happyDOM.abort();
  if (originalAnimate) {
    Object.defineProperty(testWindow.Element.prototype, "animate", originalAnimate);
  }
  for (const [name, descriptor] of Object.entries(originalGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

describe("SearchBox history & SearchContent default source", () => {
  test("clicking a search history item triggers search and closes dropdown without inert blocking", async () => {
    const onSearch = mock(() => {});
    await act(async () => {
      root.render(
        <AppRouterContext.Provider value={router}>
          <MotionProvider>
            <SearchBox onSearch={onSearch} />
          </MotionProvider>
        </AppRouterContext.Provider>,
      );
    });

    const input = container.querySelector('input[type="search"]');
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });

    const region = container.querySelector('[aria-label="搜索历史"]');
    expect(region).not.toBeNull();
    expect(region.hasAttribute("inert")).toBe(false);

    const buttons = Array.from(region.querySelectorAll("button"));
    const targetBtn = buttons.find((btn) => btn.textContent?.includes("漫长的季节"));
    expect(targetBtn).toBeDefined();

    await act(async () => {
      targetBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      targetBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith("漫长的季节");
    expect(container.querySelector('[aria-label="搜索历史"]')).toBeNull();

    await act(async () => {
      input.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const deleteBtn = container.querySelector('button[aria-label="删除搜索记录 狂飙"]');
    expect(deleteBtn).not.toBeNull();
    await act(async () => {
      deleteBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(searchHistoryStore.getState().searchHistory).not.toContain("狂飙");
  });

  test("blank or whitespace-only submit shows alert near input and blocks navigation until input becomes non-empty", async () => {
    const push = mock(() => {});
    const testRouter = { ...router, push };
    await act(async () => {
      root.render(
        <AppRouterContext.Provider value={testRouter}>
          <MotionProvider>
            <SearchBox />
          </MotionProvider>
        </AppRouterContext.Provider>,
      );
    });

    const form = container.querySelector('form[role="search"]');
    const input = container.querySelector('input[type="search"]');
    const setInputValue = (value) => {
      const setter = Object.getOwnPropertyDescriptor(testWindow.HTMLInputElement.prototype, "value").set;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("请输入影片名称");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    expect(push).not.toHaveBeenCalled();

    await act(async () => setInputValue("   "));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("请输入影片名称");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(push).not.toHaveBeenCalled();

    await act(async () => setInputValue(" 星际穿越 "));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBeNull();
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toBe(`/search?q=${encodeURIComponent("星际穿越")}`);
  });

  test("compact search alert uses absolute overlay positioning instead of pushing the navbar layout", async () => {
    await act(async () => {
      root.render(
        <AppRouterContext.Provider value={router}>
          <MotionProvider>
            <SearchBox compact />
          </MotionProvider>
        </AppRouterContext.Provider>,
      );
    });

    const form = container.querySelector('form[role="search"]');
    const alertBefore = container.querySelector('[role="alert"]');
    expect(alertBefore).toBeNull();
    const containerElement = form.parentElement;
    expect(containerElement.classList.contains("relative")).toBe(true);

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("请输入影片名称");
    expect(alert.classList.contains("absolute")).toBe(true);
    expect(alert.classList.contains("top-full")).toBe(true);
    expect(alert.classList.contains("left-0")).toBe(true);
    expect(alert.classList.contains("z-[60]")).toBe(true);
    expect(alert.parentElement).toBe(containerElement);
    expect(form.contains(alert)).toBe(false);
  });

  test("SearchContent defaults to all sources when URL has no source parameter", async () => {
    const location = new URL("/search?q=film", "https://nexttv.test");
    await act(async () => {
      root.render(
        <AppRouterContext.Provider value={router}>
          <PathnameContext.Provider value={location.pathname}>
            <SearchParamsContext.Provider value={location.searchParams}>
              <MotionProvider>
                <SearchContent />
              </MotionProvider>
            </SearchParamsContext.Provider>
          </PathnameContext.Provider>
        </AppRouterContext.Provider>,
      );
    });

    const filterGroup = container.querySelector('[aria-label="视频源筛选"]');
    expect(filterGroup).not.toBeNull();
    const allChip = Array.from(filterGroup.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "全部源",
    );
    expect(allChip).toBeDefined();
    expect(allChip.getAttribute("aria-pressed")).toBe("true");

    const requestedUrls = requests.mock.calls.map((args) => decodeURIComponent(String(args[0])));
    expect(requestedUrls.some((u) => u.includes("https://cms.test/one"))).toBe(true);
    expect(requestedUrls.some((u) => u.includes("https://cms.test/two"))).toBe(true);
  });
});
