#!/usr/bin/env bun
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Database } from "bun:sqlite";
import { getDb } from "../lib/db.js";
import {
  DEFAULT_IMPORT_BATCH_SIZE,
  MAX_IMPORT_BATCH_SIZE,
  MIN_IMPORT_BATCH_SIZE,
  importZenavoUsageSnapshot,
  reconcileUsageSnapshot,
  validateUsageSnapshot,
  ZenavoUsageError,
} from "../lib/zenavo-usage.js";

const USAGE = `Usage: bun scripts/import-zenavo-usage.mjs --file <snapshot.json> [options]

Options:
  --file <path>         Required. Path to a Zenavo usage snapshot JSON file.
  --dry-run             Validate and simulate the import without writing data.
  --batch-size <n>      Samples per transaction (${MIN_IMPORT_BATCH_SIZE}-${MAX_IMPORT_BATCH_SIZE}, default ${DEFAULT_IMPORT_BATCH_SIZE}).
  --reconcile-only      Validate the snapshot and reconcile against existing DB data only.
  --backup-to <path>    Create a VACUUM INTO backup before importing (import mode only).
  --help                Show this help.

Reconciliation notes:
  Reconcile performs a 1:1 equality check of this single snapshot against ALL
  database samples for the same project/service (per bucket_seconds).
  Importing snapshots for different time windows in the future will require
  extending reconciliation with an incremental mode.

Exit codes:
  0  success and reconciliation has no unexplained differences
  1  database/runtime error
  2  invalid arguments or sensitive field rejected
  3  invalid snapshot/sample data
  4  reconciliation has unexplained differences
`;

function parseIntegerArg(raw, name) {
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
    throw new ZenavoUsageError(`参数 ${name} 必须为整数`, "INVALID_ARGUMENT");
  }
  const value = Number(raw.trim());
  if (
    !Number.isSafeInteger(value) ||
    value < MIN_IMPORT_BATCH_SIZE ||
    value > MAX_IMPORT_BATCH_SIZE
  ) {
    throw new ZenavoUsageError(
      `参数 ${name} 必须为 ${MIN_IMPORT_BATCH_SIZE}-${MAX_IMPORT_BATCH_SIZE} 的整数`,
      "INVALID_ARGUMENT",
    );
  }
  return value;
}

function parseArgs(argv) {
  const config = {
    file: null,
    dryRun: false,
    reconcileOnly: false,
    batchSize: DEFAULT_IMPORT_BATCH_SIZE,
    backupTo: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      config.help = true;
    } else if (arg === "--dry-run") {
      config.dryRun = true;
    } else if (arg === "--reconcile-only") {
      config.reconcileOnly = true;
    } else if (arg === "--file") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new ZenavoUsageError("参数 --file 需要文件路径", "INVALID_ARGUMENT");
      }
      config.file = value;
      i += 1;
    } else if (arg.startsWith("--file=")) {
      config.file = arg.slice("--file=".length);
    } else if (arg === "--batch-size") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new ZenavoUsageError(
          "参数 --batch-size 需要整数值",
          "INVALID_ARGUMENT",
        );
      }
      config.batchSize = parseIntegerArg(value, "--batch-size");
      i += 1;
    } else if (arg.startsWith("--batch-size=")) {
      config.batchSize = parseIntegerArg(
        arg.slice("--batch-size=".length),
        "--batch-size",
      );
    } else if (arg === "--backup-to") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new ZenavoUsageError(
          "参数 --backup-to 需要文件路径",
          "INVALID_ARGUMENT",
        );
      }
      config.backupTo = value;
      i += 1;
    } else if (arg.startsWith("--backup-to=")) {
      config.backupTo = arg.slice("--backup-to=".length);
    } else {
      throw new ZenavoUsageError(`未知参数：${arg}`, "INVALID_ARGUMENT");
    }
  }

  if (config.help) return config;
  if (!config.file || !config.file.trim()) {
    throw new ZenavoUsageError("缺少必填参数 --file", "INVALID_ARGUMENT");
  }
  if (config.backupTo !== null && !config.backupTo.trim()) {
    throw new ZenavoUsageError(
      "参数 --backup-to 需要文件路径",
      "INVALID_ARGUMENT",
    );
  }
  if (config.dryRun && config.reconcileOnly) {
    throw new ZenavoUsageError(
      "--dry-run 与 --reconcile-only 不能同时使用",
      "INVALID_ARGUMENT",
    );
  }
  if (config.backupTo !== null && (config.dryRun || config.reconcileOnly)) {
    throw new ZenavoUsageError(
      "--backup-to 仅支持导入模式（不支持 --dry-run 或 --reconcile-only）",
      "INVALID_ARGUMENT",
    );
  }
  return config;
}

function loadSnapshotFile(filePath) {
  let buffer;
  try {
    buffer = fs.readFileSync(filePath);
  } catch {
    throw new ZenavoUsageError("无法读取快照文件", "IO_ERROR");
  }
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  let text = buffer.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ZenavoUsageError("快照文件不是有效的 JSON", "INVALID_SNAPSHOT");
  }
  return { payload, sha256 };
}

function backupDatabase(db, backupTo) {
  const resolved = path.resolve(backupTo);
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  } catch {
    throw new ZenavoUsageError("无法创建备份目录", "IO_ERROR");
  }
  if (fs.existsSync(resolved)) {
    throw new ZenavoUsageError("备份目标文件已存在", "IO_ERROR");
  }
  const escapedPath = resolved.replace(/'/g, "''");
  try {
    db.exec(`VACUUM INTO '${escapedPath}'`);
  } catch {
    throw new ZenavoUsageError("VACUUM INTO 备份失败", "DB_ERROR");
  }
  let backupDb;
  try {
    backupDb = new Database(resolved, { readonly: true });
    const rows = backupDb.query("PRAGMA integrity_check").all();
    const firstRow = rows?.[0];
    const result = firstRow ? Object.values(firstRow)[0] : null;
    if (result !== "ok") {
      throw new ZenavoUsageError(
        "备份数据库 integrity_check 校验失败",
        "DB_ERROR",
      );
    }
  } catch (error) {
    if (error instanceof ZenavoUsageError) throw error;
    throw new ZenavoUsageError(
      "备份数据库 integrity_check 校验失败",
      "DB_ERROR",
    );
  } finally {
    try {
      backupDb?.close();
    } catch {
      // ignore close errors
    }
  }
  return { backupTo: resolved, integrityCheck: "ok" };
}

function exitCodeForError(error) {
  if (error instanceof ZenavoUsageError) {
    if (error.code === "SENSITIVE_FIELD" || error.code === "INVALID_ARGUMENT") {
      return 2;
    }
    if (error.code === "INVALID_SAMPLE" || error.code === "INVALID_SNAPSHOT") {
      return 3;
    }
    if (error.code === "INVALID_QUERY_PARAM") return 2;
  }
  return 1;
}

function outputJson(stream, value) {
  stream.write(`${JSON.stringify(value)}\n`);
}

function main() {
  let config;
  try {
    config = parseArgs(process.argv.slice(2));
  } catch (error) {
    const exitCode = exitCodeForError(error);
    outputJson(process.stderr, {
      ok: false,
      error: {
        code: error instanceof ZenavoUsageError ? error.code : "RUNTIME_ERROR",
        message: error?.message || "运行失败",
      },
    });
    return exitCode;
  }

  if (config.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  let db = null;
  try {
    const { payload, sha256 } = loadSnapshotFile(config.file);
    // Validate before opening/touching the database so rejected snapshots
    // never create or modify data.
    validateUsageSnapshot(payload);

    db = getDb();

    if (config.reconcileOnly) {
      const reconcile = reconcileUsageSnapshot(db, payload);
      const exitCode = reconcile.unexplainedDiffCount > 0 ? 4 : 0;
      outputJson(process.stdout, {
        ok: exitCode === 0,
        mode: "reconcile-only",
        dryRun: false,
        payloadSha256: sha256,
        reconcile,
        exitCode,
      });
      return exitCode;
    }

    if (config.dryRun) {
      const result = importZenavoUsageSnapshot(db, payload, {
        dryRun: true,
        batchSize: config.batchSize,
        payloadSha256: sha256,
      });
      outputJson(process.stdout, {
        ok: true,
        mode: "dry-run",
        dryRun: true,
        payloadSha256: sha256,
        import: result,
        reconcile: null,
        backup: null,
        exitCode: 0,
      });
      return 0;
    }

    const backup = config.backupTo
      ? backupDatabase(db, config.backupTo)
      : null;
    const importResult = importZenavoUsageSnapshot(db, payload, {
      batchSize: config.batchSize,
      payloadSha256: sha256,
    });
    const reconcile = reconcileUsageSnapshot(db, payload);
    const exitCode = reconcile.unexplainedDiffCount > 0 ? 4 : 0;
    outputJson(process.stdout, {
      ok: exitCode === 0,
      mode: "import",
      dryRun: false,
      payloadSha256: sha256,
      import: importResult,
      reconcile,
      backup,
      exitCode,
    });
    return exitCode;
  } catch (error) {
    const exitCode = exitCodeForError(error);
    outputJson(process.stderr, {
      ok: false,
      error: {
        code: error instanceof ZenavoUsageError ? error.code : "RUNTIME_ERROR",
        message: error?.message || "运行失败",
      },
    });
    return exitCode;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

process.exitCode = main();
