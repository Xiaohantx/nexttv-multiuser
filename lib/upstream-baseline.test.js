import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  UPSTREAM_REPO,
  UpstreamBaselineError,
  formatUpstreamBaseline,
  resolveUpstreamBaseline,
} from "./upstream-baseline";

const COMMIT = "553891acd0c4167eae4dc0a406a73e465020e8e6";
let tempRoot;

beforeAll(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), "nexttv-baseline-"));
});

afterAll(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

async function writeBaseline(dir, relativePath, content) {
  const target = path.join(dir, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(
    target,
    typeof content === "string" ? content : JSON.stringify(content),
    "utf8",
  );
  return target;
}

describe("upstream baseline formatting", () => {
  test("known commit formats display text and GitHub commit url", () => {
    const result = formatUpstreamBaseline({
      repo: UPSTREAM_REPO,
      commit: COMMIT.toUpperCase(),
      tag: null,
    });
    expect(result).toEqual({
      status: "commit",
      repo: "SeqCrafter/NextTV",
      tag: null,
      commit: COMMIT,
      shortCommit: "553891a",
      displayText: "提交 553891a",
      url: `https://github.com/SeqCrafter/NextTV/commit/${COMMIT}`,
    });
  });

  test("known tag takes priority over commit and links to release tag", () => {
    const result = formatUpstreamBaseline({
      repo: UPSTREAM_REPO,
      commit: COMMIT,
      tag: "v2.3.0",
    });
    expect(result.status).toBe("tag");
    expect(result.displayText).toBe("v2.3.0");
    expect(result.commit).toBe(COMMIT);
    expect(result.shortCommit).toBe("553891a");
    expect(result.url).toBe(
      "https://github.com/SeqCrafter/NextTV/releases/tag/v2.3.0",
    );
  });

  test("explicit unrecorded mode returns 未记录 without link", () => {
    const result = formatUpstreamBaseline({
      mode: "unrecorded",
      repo: UPSTREAM_REPO,
      commit: null,
      tag: null,
    });
    expect(result).toEqual({
      status: "unrecorded",
      repo: "SeqCrafter/NextTV",
      tag: null,
      commit: null,
      shortCommit: null,
      displayText: "未记录",
      url: null,
    });
  });

  test("null or empty commit and tag fall back to unrecorded", () => {
    expect(
      formatUpstreamBaseline({ repo: UPSTREAM_REPO, commit: "", tag: null }),
    ).toEqual({
      status: "unrecorded",
      repo: "SeqCrafter/NextTV",
      tag: null,
      commit: null,
      shortCommit: null,
      displayText: "未记录",
      url: null,
    });
  });

  test("rejects invalid repo code INVALID_REPO", () => {
    expect(() =>
      formatUpstreamBaseline({
        repo: "https://evil.example/NextTV",
        commit: COMMIT,
        tag: null,
      }),
    ).toThrow(UpstreamBaselineError);
    try {
      formatUpstreamBaseline({ repo: "Other/Repo", commit: COMMIT, tag: null });
    } catch (error) {
      expect(error.code).toBe("INVALID_REPO");
    }
  });

  test("rejects invalid commit such as truncated SHA with INVALID_BASELINE_FORMAT", () => {
    for (const commit of ["553891a", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", 123]) {
      expect(() =>
        formatUpstreamBaseline({ repo: UPSTREAM_REPO, commit, tag: null }),
      ).toThrow(UpstreamBaselineError);
    }
    try {
      formatUpstreamBaseline({ repo: UPSTREAM_REPO, commit: "553891a", tag: null });
    } catch (error) {
      expect(error.code).toBe("INVALID_BASELINE_FORMAT");
    }
  });

  test("rejects invalid tags including path traversal", () => {
    for (const tag of ["../v2.3.0", "v2..3", "-bad", "bad/tag", "a".repeat(65), 42]) {
      expect(() =>
        formatUpstreamBaseline({ repo: UPSTREAM_REPO, commit: COMMIT, tag }),
      ).toThrow(UpstreamBaselineError);
    }
  });
});

describe("resolveUpstreamBaseline file resolution", () => {
  test("reads explicit filePath", async () => {
    const dir = await mkdtemp(path.join(tempRoot, "explicit-"));
    const file = await writeBaseline(dir, "baseline.json", {
      repo: UPSTREAM_REPO,
      commit: COMMIT,
      tag: null,
    });
    const result = await resolveUpstreamBaseline({ filePath: file });
    expect(result.status).toBe("commit");
    expect(result.shortCommit).toBe("553891a");
  });

  test("prefers .next baseline over config source when both exist", async () => {
    const cwd = await mkdtemp(path.join(tempRoot, "prefer-"));
    await writeBaseline(cwd, "config/upstream-baseline.json", {
      repo: UPSTREAM_REPO,
      commit: "1111111111111111111111111111111111111111",
      tag: null,
    });
    await writeBaseline(cwd, ".next/upstream-baseline.json", {
      schemaVersion: 1,
      mode: "recorded",
      repo: UPSTREAM_REPO,
      commit: COMMIT,
      tag: null,
      builtAt: "2026-12-19T09:00:00.000Z",
    });
    const result = await resolveUpstreamBaseline({ cwd });
    expect(result.status).toBe("commit");
    expect(result.commit).toBe(COMMIT);
  });

  test("falls back to config source when .next baseline is missing", async () => {
    const cwd = await mkdtemp(path.join(tempRoot, "fallback-"));
    await writeBaseline(cwd, "config/upstream-baseline.json", {
      repo: UPSTREAM_REPO,
      commit: COMMIT,
      tag: null,
    });
    const result = await resolveUpstreamBaseline({ cwd });
    expect(result.status).toBe("commit");
    expect(result.commit).toBe(COMMIT);
  });

  test("degrades to unrecorded when both .next and config files are missing", async () => {
    const cwd = await mkdtemp(path.join(tempRoot, "missing-"));
    const result = await resolveUpstreamBaseline({ cwd });
    expect(result).toEqual({
      status: "unrecorded",
      repo: "SeqCrafter/NextTV",
      tag: null,
      commit: null,
      shortCommit: null,
      displayText: "未记录",
      url: null,
    });
  });

  test("throws BASELINE_READ_FAILED on corrupted JSON", async () => {
    const dir = await mkdtemp(path.join(tempRoot, "corrupt-"));
    const file = await writeBaseline(dir, "broken.json", "{not-json");
    let caught;
    try {
      await resolveUpstreamBaseline({ filePath: file });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(UpstreamBaselineError);
    expect(caught.code).toBe("BASELINE_READ_FAILED");
  });

  test("throws BASELINE_READ_FAILED when baseline JSON is not an object", async () => {
    const dir = await mkdtemp(path.join(tempRoot, "non-object-"));
    const file = await writeBaseline(dir, "array.json", "[1,2,3]");
    let caught;
    try {
      await resolveUpstreamBaseline({ filePath: file });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(UpstreamBaselineError);
    expect(caught.code).toBe("BASELINE_READ_FAILED");
  });

  test("throws INVALID_REPO when file contains untrusted repo", async () => {
    const dir = await mkdtemp(path.join(tempRoot, "invalid-repo-"));
    const file = await writeBaseline(dir, "bad-repo.json", {
      repo: "Evil/Repo",
      commit: COMMIT,
      tag: null,
    });
    let caught;
    try {
      await resolveUpstreamBaseline({ filePath: file });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(UpstreamBaselineError);
    expect(caught.code).toBe("INVALID_REPO");
  });

  test("throws INVALID_BASELINE_FORMAT when file contains invalid tag or commit", async () => {
    const dir = await mkdtemp(path.join(tempRoot, "invalid-format-"));
    const badTag = await writeBaseline(dir, "bad-tag.json", {
      repo: UPSTREAM_REPO,
      commit: COMMIT,
      tag: "../escape",
    });
    const badCommit = await writeBaseline(dir, "bad-commit.json", {
      repo: UPSTREAM_REPO,
      commit: "553891a",
      tag: null,
    });
    for (const file of [badTag, badCommit]) {
      let caught;
      try {
        await resolveUpstreamBaseline({ filePath: file });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(UpstreamBaselineError);
      expect(caught.code).toBe("INVALID_BASELINE_FORMAT");
    }
  });
});
