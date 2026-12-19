import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

let testWindow;
let createRoot;
let ContinueWatching;
let authStore;
let historyStore;
let settingsStore;
let originalGlobals;
let originalAuth;
let originalHistory;
let originalSettings;
let container;
let root;
const originalFetch = globalThis.fetch;

beforeAll(async () => {
  testWindow = new Window({ url: "https://nexttv.test/" });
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
    KeyboardEvent: testWindow.KeyboardEvent,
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
  ({ ContinueWatching } = await import("./ContinueWatching"));
  ({ useAuthStore: authStore } = await import("../store/useAuthStore"));
  ({ usePlayHistoryStore: historyStore } = await import("../store/usePlayHistoryStore"));
  ({ useSettingsStore: settingsStore } = await import("../store/useSettingsStore"));
  originalAuth = authStore.getState();
  originalHistory = historyStore.getState();
  originalSettings = settingsStore.getState();
});

beforeEach(() => {
  authStore.setState({ hydrated: false, user: null, siteConfig: null, lastSyncedUserId: null });
  historyStore.setState({ playHistory: [] });
  settingsStore.setState({ videoSources: [] });
  globalThis.fetch = mock(() => Promise.resolve(new Response(JSON.stringify({}), { headers: { "Content-Type": "application/json" } })));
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
  authStore.setState(originalAuth);
  historyStore.setState(originalHistory);
  settingsStore.setState(originalSettings);
  await testWindow.happyDOM.abort();
  for (const [name, descriptor] of Object.entries(originalGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

function renderContinueWatching(playHistory, push = () => {}) {
  const router = {
    push,
    replace: () => {},
    prefetch: () => {},
    refresh: () => {},
    back: () => {},
    forward: () => {},
  };
  return act(async () => {
    root.render(
      <AppRouterContext.Provider value={router}>
        <ContinueWatching playHistory={playHistory} />
      </AppRouterContext.Provider>,
    );
  });
}

describe("ContinueWatching states", () => {
  test("does not show the empty copy before hydration and shows a compact single line once confirmed empty", async () => {
    await renderContinueWatching([]);
    expect(container.textContent).not.toContain("暂无观看记录");
    expect(container.querySelector('[aria-label="继续观看"]')).toBeNull();

    await act(async () => {
      authStore.setState({ hydrated: true });
    });
    const section = container.querySelector('[aria-label="继续观看"]');
    expect(section).not.toBeNull();
    expect(section.textContent).toContain("暂无观看记录");
    expect(container.querySelectorAll('[role="link"]')).toHaveLength(0);
  });

  test("whole card resumes playback and delete button removes history without navigating", async () => {
    authStore.setState({ hydrated: true });
    const record = {
      source: "two",
      source_name: "Source Two",
      id: "7",
      title: "Film",
      poster: "",
      year: "2026",
      currentEpisodeIndex: 2,
      totalEpisodes: 12,
      currentTime: 50,
      duration: 100,
      progress: 50,
    };
    historyStore.setState({ playHistory: [record] });
    const push = mock(() => {});
    await renderContinueWatching([record], push);

    const card = container.querySelector('[role="link"]');
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Film");
    expect(card.textContent).toContain("第3集");
    expect(card.textContent).toContain("已看 50%");

    await act(async () => {
      card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toBe("/play/7?source=two");

    const deleteButton = container.querySelector('button[aria-label="删除 Film 的观看记录"]');
    expect(deleteButton).not.toBeNull();
    await act(async () => {
      deleteButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(historyStore.getState().playHistory).toHaveLength(0);
  });
});
