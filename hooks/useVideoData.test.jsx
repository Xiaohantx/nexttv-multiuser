import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, useEffect, useState } from "react";
import { Window } from "happy-dom";

let testWindow;
let createRoot;
let useVideoData;
let settingsStore;
let historyStore;
let originalGlobals;
let originalSettings;
let originalHistory;
let container;
let root;
let latest;
let requests;
const originalFetch = globalThis.fetch;

const sourceTwo = { id: "two", key: "two", name: "Source Two", url: "https://cms.test/two", enabled: true };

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
      vod_douban_id: 12345,
      vod_actor: "Source Actor One,Source Actor Two",
      ...overrides,
    }],
  };
}

function Probe({ options = {}, onUpdate }) {
  const [episode, setEpisode] = useState(0);
  const data = useVideoData("7", "two", setEpisode, options);
  useEffect(() => {
    onUpdate?.(data);
  }, [data, onUpdate]);
  return (
    <div data-loading={String(data.loading)} data-error={data.error || ""}>
      {data.videoDetail?.title || ""}:{episode}
    </div>
  );
}

const recordLatest = (value) => { latest = value; };

beforeAll(async () => {
  testWindow = new Window({ url: "https://nexttv.test/play/7?source=two" });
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
    localStorage: testWindow.localStorage,
    sessionStorage: testWindow.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  originalGlobals = Object.fromEntries(
    Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ useVideoData } = await import("./useVideoData"));
  ({ useSettingsStore: settingsStore } = await import("../store/useSettingsStore"));
  ({ usePlayHistoryStore: historyStore } = await import("../store/usePlayHistoryStore"));
  originalSettings = settingsStore.getState();
  originalHistory = historyStore.getState();
});

beforeEach(() => {
  spyOn(console, "log").mockImplementation(() => {});
  spyOn(console, "warn").mockImplementation(() => {});
  spyOn(console, "error").mockImplementation(() => {});
  settingsStore.setState({ videoSources: [sourceTwo] });
  historyStore.setState({ playHistory: [] });
  latest = null;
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

describe("useVideoData actor decoupling and retry", () => {
  test("makes detail playable immediately while a slow Douban actor request is still pending", async () => {
    let resolveActor;
    let actorRequest;
    globalThis.fetch = mock((url, init) => {
      const requestUrl = String(url);
      if (requestUrl.startsWith("/api/detail")) {
        return Promise.resolve(Response.json(detailPayload()));
      }
      if (requestUrl.startsWith("/api/actor")) {
        actorRequest = { url: requestUrl, init };
        return new Promise((resolve) => {
          resolveActor = resolve;
        });
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    await act(async () => {
      root.render(<Probe options={{ timeoutMs: 20 }} onUpdate={recordLatest} />);
    });
    await flush();

    // Wait past the detail timeout while the actor request is still hanging.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(latest.loading).toBe(false);
    expect(latest.error).toBeNull();
    expect(latest.errorType).toBeNull();
    expect(latest.videoDetail?.title).toBe("Film Title");
    expect(latest.videoDetail?.episodes).toEqual(["https://example.test/video.m3u8"]);
    expect(latest.doubanActors).toEqual([]);
    expect(actorRequest).toBeDefined();
    expect(actorRequest.init?.signal).toBeDefined();
    expect(actorRequest.init.signal.aborted).toBe(false);

    await act(async () => {
      resolveActor(Response.json({
        code: 200,
        data: [{ id: "a1", name: "Douban Actor", avatar: "https://img1.doubanio.com/view/a.jpg" }],
      }));
    });
    await flush();
    expect(latest.doubanActors).toHaveLength(1);
    expect(latest.doubanActors[0].name).toBe("Douban Actor");
    expect(latest.error).toBeNull();
  });

  test("silently degrades to source actors when the Douban actor request fails", async () => {
    globalThis.fetch = mock((url) => {
      const requestUrl = String(url);
      if (requestUrl.startsWith("/api/detail")) {
        return Promise.resolve(Response.json(detailPayload({
          vod_douban_id: 777,
          vod_actor: "Source Actor One,Source Actor Two",
        })));
      }
      if (requestUrl.startsWith("/api/actor")) {
        return Promise.resolve(new Response(null, { status: 500 }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    await act(async () => {
      root.render(<Probe options={{ timeoutMs: 50 }} onUpdate={recordLatest} />);
    });
    await flush();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(latest.loading).toBe(false);
    expect(latest.error).toBeNull();
    expect(latest.videoDetail?.title).toBe("Film Title");
    expect(latest.videoDetail?.episodes).toEqual(["https://example.test/video.m3u8"]);
    expect(latest.videoDetail?.actors.map((actor) => actor.name)).toEqual(["Source Actor One", "Source Actor Two"]);
    expect(latest.doubanActors).toEqual([]);
  });

  test("retry after a completed load reset the cache and refetches detail", async () => {
    let detailCalls = 0;
    globalThis.fetch = mock((url) => {
      const requestUrl = String(url);
      if (requestUrl.startsWith("/api/detail")) {
        detailCalls += 1;
        return Promise.resolve(Response.json(detailPayload({ vod_douban_id: 0 })));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    await act(async () => {
      root.render(<Probe onUpdate={recordLatest} />);
    });
    await flush();
    expect(detailCalls).toBe(1);
    expect(latest.videoDetail?.title).toBe("Film Title");

    await act(async () => {
      latest.retry();
    });
    await flush();
    expect(detailCalls).toBe(2);
    expect(latest.loading).toBe(false);
    expect(latest.error).toBeNull();
    expect(latest.videoDetail?.title).toBe("Film Title");
  });
});
