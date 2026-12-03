import { beforeAll, describe, expect, test } from "bun:test";
import {
  createSeleneAuthCookieValue,
  verifySeleneAuthCookieValue,
} from "./session-token.js";
import { parseVodPlayUrl, splitCompositeKey } from "./selene-sources.js";

describe("Selene auth cookie & source helpers", () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = "test-selene-secret-value-for-bun-unit-tests";
  });

  test("creates and verifies Selene auth cookie (single and double encoded)", async () => {
    const user = {
      id: 1,
      username: "admin",
      role: "owner",
      token_version: 2,
    };

    const singleEncoded = await createSeleneAuthCookieValue(user);
    const parsedSingle = await verifySeleneAuthCookieValue(singleEncoded);
    expect(parsedSingle).toEqual({
      authenticated: true,
      userId: 1,
      username: "admin",
      role: "owner",
      tokenVersion: 2,
    });

    const doubleEncoded = encodeURIComponent(singleEncoded);
    const parsedDouble = await verifySeleneAuthCookieValue(doubleEncoded);
    expect(parsedDouble).toEqual(parsedSingle);
  });

  test("rejects tampered and expired Selene auth cookies", async () => {
    const user = { id: 5, username: "alice", role: "user", token_version: 1 };
    const singleEncoded = await createSeleneAuthCookieValue(user);
    const payload = JSON.parse(decodeURIComponent(singleEncoded));

    const tamperedRole = encodeURIComponent(
      JSON.stringify({ ...payload, role: "owner" }),
    );
    expect(await verifySeleneAuthCookieValue(tamperedRole)).toBeNull();

    const expired = encodeURIComponent(
      JSON.stringify({
        ...payload,
        timestamp: Date.now() - 8 * 24 * 60 * 60 * 1000,
      }),
    );
    expect(await verifySeleneAuthCookieValue(expired)).toBeNull();
  });

  test("parses composite keys and vod_play_url episodes", () => {
    expect(splitCompositeKey("dytt+123+4")).toEqual({
      source: "dytt",
      id: "123+4",
    });
    expect(splitCompositeKey("badkey")).toBeNull();

    const parsed = parseVodPlayUrl(
      "正片$https://cdn.example.com/a.mp4$$$第01集$https://cdn.example.com/ep1.m3u8?t=1#第02集$https://cdn.example.com/ep2.m3u8",
    );
    expect(parsed.episodes_titles).toEqual(["第01集", "第02集"]);
    expect(parsed.episodes).toEqual([
      "https://cdn.example.com/ep1.m3u8?t=1",
      "https://cdn.example.com/ep2.m3u8",
    ]);
  });
});
