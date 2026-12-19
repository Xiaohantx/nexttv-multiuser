import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
  UPSTREAM_REPO,
  UpstreamBaselineError,
  formatUpstreamBaseline,
} from "../lib/upstream-baseline.js";

const SCHEMA_VERSION = 1;

function readOverride(name) {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function parseMode() {
  const mode = readOverride("NEXTTV_UPSTREAM_MODE") || "recorded";
  if (mode !== "recorded" && mode !== "unrecorded") {
    throw new UpstreamBaselineError(
      "INVALID_BASELINE_FORMAT",
      `NEXTTV_UPSTREAM_MODE 非法: ${mode}`,
    );
  }
  return mode;
}

async function loadSourceBaseline(sourcePath, mode) {
  let text;
  try {
    text = await readFile(sourcePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT" && mode === "unrecorded") {
      return { repo: UPSTREAM_REPO, commit: null, tag: null };
    }
    const failure = new UpstreamBaselineError(
      "BASELINE_READ_FAILED",
      `无法读取上游基线真相源 ${sourcePath}`,
    );
    failure.cause = error;
    throw failure;
  }

  try {
    return JSON.parse(text);
  } catch (error) {
    const failure = new UpstreamBaselineError(
      "BASELINE_READ_FAILED",
      "上游基线真相源 JSON 损坏",
    );
    failure.cause = error;
    throw failure;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const unknownArgs = args.filter((arg) => arg !== "--check");
  if (unknownArgs.length > 0) {
    throw new UpstreamBaselineError(
      "INVALID_ARGUMENT",
      `不支持的参数: ${unknownArgs.join(" ")}`,
    );
  }
  const checkOnly = args.includes("--check");

  const mode = parseMode();
  const baseDir = process.cwd();
  const sourcePath = path.join(baseDir, "config", "upstream-baseline.json");
  const source = await loadSourceBaseline(sourcePath, mode);
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new UpstreamBaselineError(
      "BASELINE_READ_FAILED",
      "上游基线真相源必须为对象",
    );
  }

  const repo =
    readOverride("NEXTTV_UPSTREAM_REPO") ??
    (source.repo !== undefined ? source.repo : undefined);
  const commitOverride = readOverride("NEXTTV_UPSTREAM_COMMIT");
  const tagOverride = readOverride("NEXTTV_UPSTREAM_TAG");
  const candidate =
    mode === "unrecorded"
      ? { mode: "unrecorded", repo, commit: null, tag: null }
      : {
          mode: "recorded",
          repo,
          commit: commitOverride !== undefined ? commitOverride : source.commit,
          tag: tagOverride !== undefined ? tagOverride : source.tag,
        };

  const formatted = formatUpstreamBaseline(candidate);
  const generated = {
    schemaVersion: SCHEMA_VERSION,
    mode: formatted.status === "unrecorded" ? "unrecorded" : "recorded",
    repo: formatted.repo,
    commit: formatted.status === "unrecorded" ? null : formatted.commit ?? null,
    tag: formatted.status === "tag" ? formatted.tag : null,
    builtAt: new Date().toISOString(),
  };

  if (checkOnly) {
    console.log(
      `[upstream-baseline] OK: ${formatted.status} (${formatted.displayText})`,
    );
    return;
  }

  const outputPath = path.join(baseDir, ".next", "upstream-baseline.json");
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(generated, null, 2)}\n`, "utf8");
  console.log(
    `[upstream-baseline] wrote ${outputPath}: ${formatted.status} (${formatted.displayText})`,
  );
}

main().catch((error) => {
  console.error(
    `[upstream-baseline] ${error?.code || "ERROR"}: ${error?.message || error}`,
  );
  process.exit(1);
});
