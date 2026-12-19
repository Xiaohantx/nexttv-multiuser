import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, useEffect, useState } from "react";
import { Window } from "happy-dom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

let testWindow;
let createRoot;
let watchPlaybackFailure;
let PlaybackFailureView;
let originalGlobals;
let originalAnimate;
let container;
let root;

const router = {
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  refresh: () => {},
  back: () => {},
  forward: () => {},
};

function createFakeArt() {
  const handlers = new Map();
  return {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(handler);
    },
    off(event, handler) {
      handlers.get(event)?.delete(handler);
    },
    listenerCount(event) {
      return handlers.get(event)?.size ?? 0;
    },
    emit(event, ...args) {
      for (const handler of [...(handlers.get(event) ?? [])]) handler(...args);
    },
  };
}

function RecoveryHarness({ art, playbackTimeoutMs = 500 }) {
  const [failed, setFailed] = useState(false);
  useEffect(
    () => watchPlaybackFailure(art, {
      onPlaybackError: () => setFailed(true),
      playbackTimeoutMs,
    }),
    [art, playbackTimeoutMs],
  );
  return failed
    ? <PlaybackFailureView title="Film Title" enabledSourceCount={2} onRetry={() => {}} />
    : <p>playing</p>;
}

beforeAll(async () => {
  testWindow = new Window({ url: "https://nexttv.test/play/7?source=two" });
  originalAnimate = Object.getOwnPropertyDescriptor(testWindow.Element.prototype, "animate");
  delete testWindow.Element.prototype.animate;
  const globals = {
    window: testWindow,
    document: testWindow.document,
    navigator: testWindow.navigator,
    HTMLElement: testWindow.HTMLElement,
    HTMLInputElement: testWindow.HTMLInputElement,
    SVGElement: testWindow.SVGElement,
    Element: testWindow.Element,
    Node: testWindow.Node,
    Event: testWindow.Event,
    MouseEvent: testWindow.MouseEvent,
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
  ({ watchPlaybackFailure } = await import("./VideoPlayer"));
  ({ PlaybackFailureView } = await import("../app/(app)/play/[id]/page"));
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  mock.restore();
});

afterAll(async () => {
  await testWindow.happyDOM.abort();
  if (originalAnimate) Object.defineProperty(testWindow.Element.prototype, "animate", originalAnimate);
  for (const [name, descriptor] of Object.entries(originalGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

describe("VideoPlayer playback failure handling after ready", () => {
  test("fatal video:error after canplay still triggers recovery UI", async () => {
    const art = createFakeArt();
    await act(async () => {
      root.render(
        <AppRouterContext.Provider value={router}>
          <RecoveryHarness art={art} />
        </AppRouterContext.Provider>,
      );
    });
    expect(container.textContent).toContain("playing");
    expect(art.listenerCount("video:error")).toBe(1);

    await act(async () => {
      art.emit("video:canplay");
    });
    expect(container.textContent).toContain("playing");

    await act(async () => {
      art.emit("video:error", new Error("decode failed"));
    });
    expect(container.textContent).toContain("播放失败，请重试");
    expect([...container.querySelectorAll("a")].some((link) =>
      link.textContent.includes("搜索其他来源")
      && link.getAttribute("href") === `/search?q=${encodeURIComponent("Film Title")}`
    )).toBe(true);
  });

  test("Artplayer error after playing still triggers failure callback exactly once", async () => {
    const art = createFakeArt();
    const onPlaybackError = mock(() => {});
    const cleanup = watchPlaybackFailure(art, { onPlaybackError, playbackTimeoutMs: 500 });

    art.emit("video:playing");
    art.emit("error", new Error("artplayer error"));
    art.emit("video:error", new Error("second error"));
    expect(onPlaybackError).toHaveBeenCalledTimes(1);
    expect(onPlaybackError).toHaveBeenCalledWith("playback");
    cleanup();
    expect(art.listenerCount("video:error")).toBe(0);
  });

  test("ready event clears the timeout so no false failure is reported", async () => {
    const art = createFakeArt();
    const onPlaybackError = mock(() => {});
    watchPlaybackFailure(art, { onPlaybackError, playbackTimeoutMs: 20 });

    art.emit("video:canplay");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(onPlaybackError).not.toHaveBeenCalled();
  });
});
