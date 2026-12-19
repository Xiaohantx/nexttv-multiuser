import path from "node:path";
import { readFile } from "node:fs/promises";

export const UPSTREAM_REPO = "SeqCrafter/NextTV";

const TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/i;

export class UpstreamBaselineError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "UpstreamBaselineError";
    this.code = code;
  }
}

function isAbsent(value) {
  return value === null || value === undefined || value === "";
}

function unrecordedResult() {
  return {
    status: "unrecorded",
    repo: UPSTREAM_REPO,
    tag: null,
    commit: null,
    shortCommit: null,
    displayText: "未记录",
    url: null,
  };
}

/**
 * 校验原始基线对象并格式化为前端/接口统一结构。
 * @param {Record<string, unknown>} raw
 */
export function formatUpstreamBaseline(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new UpstreamBaselineError(
      "INVALID_BASELINE_FORMAT",
      "上游基线必须为对象",
    );
  }

  if (raw.repo !== UPSTREAM_REPO) {
    throw new UpstreamBaselineError(
      "INVALID_REPO",
      `上游仓库必须为 ${UPSTREAM_REPO}`,
    );
  }

  if (
    raw.mode !== undefined &&
    raw.mode !== null &&
    raw.mode !== "recorded" &&
    raw.mode !== "unrecorded"
  ) {
    throw new UpstreamBaselineError(
      "INVALID_BASELINE_FORMAT",
      "上游基线 mode 非法",
    );
  }

  if (raw.mode === "unrecorded") {
    if (!isAbsent(raw.commit) || !isAbsent(raw.tag)) {
      throw new UpstreamBaselineError(
        "INVALID_BASELINE_FORMAT",
        "未记录基线不应包含 commit 或 tag",
      );
    }
    return unrecordedResult();
  }

  let tag = null;
  if (!isAbsent(raw.tag)) {
    if (
      typeof raw.tag !== "string" ||
      !TAG_PATTERN.test(raw.tag) ||
      raw.tag.includes("..")
    ) {
      throw new UpstreamBaselineError(
        "INVALID_BASELINE_FORMAT",
        "上游基线 tag 非法",
      );
    }
    tag = raw.tag;
  }

  let commit = null;
  if (!isAbsent(raw.commit)) {
    if (typeof raw.commit !== "string" || !COMMIT_PATTERN.test(raw.commit)) {
      throw new UpstreamBaselineError(
        "INVALID_BASELINE_FORMAT",
        "上游基线 commit 非法",
      );
    }
    commit = raw.commit.toLowerCase();
  }

  if (tag) {
    return {
      status: "tag",
      repo: UPSTREAM_REPO,
      tag,
      commit,
      shortCommit: commit ? commit.slice(0, 7) : null,
      displayText: tag,
      url: `https://github.com/${UPSTREAM_REPO}/releases/tag/${encodeURIComponent(tag)}`,
    };
  }

  if (commit) {
    const shortCommit = commit.slice(0, 7);
    return {
      status: "commit",
      repo: UPSTREAM_REPO,
      tag: null,
      commit,
      shortCommit,
      displayText: `提交 ${shortCommit}`,
      url: `https://github.com/${UPSTREAM_REPO}/commit/${commit}`,
    };
  }

  return unrecordedResult();
}

function readFailure(error) {
  const failure = new UpstreamBaselineError(
    "BASELINE_READ_FAILED",
    "上游基线文件读取或解析失败",
  );
  if (error) failure.cause = error;
  return failure;
}

/**
 * 服务端读取并解析上游基线。
 * 优先读取选项指定的文件；否则依次读取 .next 固化文件与仓库真相源。
 * @param {{ filePath?: string, cwd?: string }} [options]
 */
export async function resolveUpstreamBaseline(options = {}) {
  const baseDir = options.cwd || process.cwd();
  const candidates = options.filePath
    ? [options.filePath]
    : [
        path.join(baseDir, ".next", "upstream-baseline.json"),
        path.join(baseDir, "config", "upstream-baseline.json"),
      ];

  for (const filePath of candidates) {
    let text;
    try {
      text = await readFile(filePath, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw readFailure(error);
    }

    let raw;
    try {
      raw = JSON.parse(text);
    } catch (error) {
      throw readFailure(error);
    }

    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw readFailure();
    }

    return formatUpstreamBaseline(raw);
  }

  return unrecordedResult();
}
