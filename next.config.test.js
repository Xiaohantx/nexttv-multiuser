import { describe, expect, test } from "bun:test";
import {
  DEFAULT_CACHE_MAX_MEMORY_SIZE,
  resolveCacheMaxMemorySize,
} from "./next.config.mjs";

describe("next.config cacheMaxMemorySize", () => {
  test("defaults to 8 MiB in bytes", () => {
    expect(DEFAULT_CACHE_MAX_MEMORY_SIZE).toBe(8388608);
    expect(resolveCacheMaxMemorySize(undefined)).toBe(8388608);
    expect(resolveCacheMaxMemorySize("")).toBe(8388608);
    expect(resolveCacheMaxMemorySize("   ")).toBe(8388608);
  });

  test("accepts non-negative integer byte values", () => {
    expect(resolveCacheMaxMemorySize("0")).toBe(0);
    expect(resolveCacheMaxMemorySize("4194304")).toBe(4194304);
    expect(resolveCacheMaxMemorySize(" 8388608 ")).toBe(8388608);
  });

  test("falls back to the default for invalid values", () => {
    for (const raw of ["-1", "1.5", "4mb", "abc", "1e6", "Infinity", "NaN", "9007199254740992"]) {
      expect(resolveCacheMaxMemorySize(raw)).toBe(8388608);
    }
  });
});
