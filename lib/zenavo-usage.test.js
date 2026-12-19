import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { NextRequest } from "next/server";
import {
  createUser,
  getDb,
  resetDbForTests,
  updateSiteConfig,
  upsertUserFavorite,
  upsertUserPlayHistory,
  upsertUserPreferences,
  upsertUserSearchHistory,
} from "./db.js";
import {
  importZenavoUsageSnapshot,
  parseUsageQueryParams,
  queryZenavoUsage,
  reconcileUsageSnapshot,
  validateUsageSnapshot,
  ZenavoUsageError,
} from "./zenavo-usage.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexttv-zenavo-test-"));

const BASE_CAPTURED_AT = "2026-12-19T16:05:00.000Z";
const BASE_TS = Date.parse("2026-12-19T16:00:00.000Z") / 1000;

function tsAt(offsetSeconds) {
  return BASE_TS + offsetSeconds;
}

function makeSnapshot(overrides = {}) {
  return {
    schemaVersion: 1,
    capturedAt: BASE_CAPTURED_AT,
    projectId: "synthetic-project",
    serviceId: "synthetic-service",
    serviceName: "Synthetic Service",
    limits: { memory_mb: 256, cpus: 1 },
    series: [
      {
        requestedHours: 0.1,
        effectiveHours: 0.1,
        bucket_seconds: 60,
        points: [[tsAt(0), 100, 16 * 1024 * 1024]],
      },
    ],
    ...overrides,
  };
}

function makeFullSnapshot() {
  return makeSnapshot({
    series: [
      {
        requestedHours: 0.1,
        effectiveHours: 0.1,
        bucket_seconds: 60,
        points: [
          [tsAt(0), 100, 16 * 1024 * 1024],
          [tsAt(60), 200, 32 * 1024 * 1024],
          [tsAt(120), 300, 48 * 1024 * 1024],
          [tsAt(180), 150, 20 * 1024 * 1024],
          [tsAt(240), 250, 40 * 1024 * 1024],
          [tsAt(300), 350, 64 * 1024 * 1024],
        ],
      },
    ],
  });
}

function makeMultiGranularitySnapshot() {
  return makeSnapshot({
    series: [
      {
        requestedHours: 1,
        effectiveHours: 1,
        bucket_seconds: 60,
        points: [[tsAt(0), 120, 40 * 1024 * 1024]],
      },
      {
        requestedHours: 1,
        effectiveHours: 1,
        bucket_seconds: 180,
        points: [[tsAt(0), 240, 60 * 1024 * 1024]],
      },
      {
        requestedHours: 1,
        effectiveHours: 1,
        bucket_seconds: 360,
        points: [[tsAt(0), 360, 80 * 1024 * 1024]],
      },
    ],
  });
}

function expectZenavoError(fn, code) {
  let caught = null;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ZenavoUsageError);
  expect(caught.code).toBe(code);
  return caught;
}

function tableCounts(db) {
  return {
    runs: Number(
      db.query("SELECT COUNT(*) AS cnt FROM zenavo_usage_import_runs").get().cnt,
    ),
    samples: Number(
      db.query("SELECT COUNT(*) AS cnt FROM zenavo_usage_samples").get().cnt,
    ),
  };
}

beforeEach(() => {
  resetDbForTests();
  for (const name of fs.readdirSync(tmpDir)) {
    fs.rmSync(path.join(tmpDir, name), { force: true, recursive: true });
  }
  process.env.DATA_DIR = tmpDir;
  process.env.ADMIN_USERNAME = "admin";
  process.env.ADMIN_PASSWORD = "initpass";
});

afterAll(() => {
  resetDbForTests();
  fs.rmSync(tmpDir, { force: true, recursive: true });
});

describe("Zenavo usage schema and domain layer", () => {
  test("initializes idempotent additive DDL without touching the seven business tables", async () => {
    const db = getDb();
    const owner = await createUser({ username: "alice", password: "alice123" });
    updateSiteConfig({ siteName: "Synthetic Site" });
    upsertUserPlayHistory(owner.id, {
      source: "synthetic",
      id: "v1",
      title: "Synthetic Video",
      currentTime: 12,
      duration: 120,
    });
    upsertUserFavorite(owner.id, {
      source: "synthetic",
      id: "v1",
      title: "Synthetic Video",
    });
    upsertUserSearchHistory(owner.id, "synthetic-keyword");
    upsertUserPreferences(owner.id, {
      blockAdEnabled: true,
      skipConfig: { enable: true, intro_time: 5, outro_time: 10 },
    });

    const businessTables = [
      "users",
      "site_config",
      "user_play_history",
      "user_favorites",
      "user_search_history",
      "user_preferences",
      "email_verification_codes",
    ];
    const expectedColumns = {
      users: [
        "id",
        "username",
        "password_hash",
        "role",
        "disabled",
        "token_version",
        "created_at",
        "updated_at",
        "email",
        "email_verified",
      ],
      site_config: ["key", "value_json", "updated_at"],
      user_play_history: [
        "user_id",
        "source",
        "video_id",
        "source_name",
        "title",
        "poster",
        "year",
        "current_episode_index",
        "total_episodes",
        "current_time",
        "duration",
        "progress",
        "updated_at",
      ],
      user_favorites: [
        "user_id",
        "source",
        "video_id",
        "source_name",
        "title",
        "year",
        "total_episodes",
        "type",
        "genre",
        "poster",
        "added_at",
      ],
      user_search_history: ["user_id", "keyword", "updated_at"],
      user_preferences: [
        "user_id",
        "block_ad_enabled",
        "skip_config_json",
        "updated_at",
      ],
      email_verification_codes: [
        "id",
        "email",
        "purpose",
        "code_hash",
        "user_id",
        "attempts",
        "expires_at",
        "consumed_at",
        "created_at",
      ],
    };

    const tableNames = db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(tableNames).toEqual(
      [...businessTables, "zenavo_usage_import_runs", "zenavo_usage_samples"].sort(),
    );
    for (const table of businessTables) {
      const columns = db
        .query(`PRAGMA table_info(${table})`)
        .all()
        .map((col) => col.name);
      expect(columns).toEqual(expectedColumns[table]);
    }

    const sampleInfo = db.query("PRAGMA table_info(zenavo_usage_samples)").all();
    const pkColumns = sampleInfo
      .filter((col) => col.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((col) => col.name);
    expect(pkColumns).toEqual([
      "project_id",
      "service_id",
      "bucket_seconds",
      "bucket_ts",
    ]);
    const foreignKeys = db
      .query("PRAGMA foreign_key_list(zenavo_usage_samples)")
      .all();
    expect(
      foreignKeys.some(
        (fk) =>
          fk.table === "zenavo_usage_import_runs" &&
          fk.from === "run_id" &&
          fk.on_delete === "RESTRICT",
      ),
    ).toBe(true);

    const snapshotBusinessRows = (conn) =>
      Object.fromEntries(
        businessTables.map((table) => [
          table,
          conn.query(`SELECT * FROM ${table} ORDER BY rowid`).all(),
        ]),
      );
    const before = snapshotBusinessRows(db);

    // Re-running initSchemaAndSeed via getDb must remain idempotent.
    resetDbForTests();
    const reopened = getDb();
    expect(tableCounts(reopened)).toEqual({ runs: 0, samples: 0 });
    expect(before.users.length).toBe(2);

    const payload = makeFullSnapshot();
    const imported = importZenavoUsageSnapshot(reopened, payload, {
      batchSize: 2,
    });
    expect(imported.status).toBe("completed");
    expect(snapshotBusinessRows(reopened)).toEqual(before);

    const tableNamesAfter = reopened
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(tableNamesAfter).toEqual(tableNames);
  });

  test("stores standardized units and permits multiple granularities at the same timestamp", () => {
    const db = getDb();
    const payload = makeMultiGranularitySnapshot();
    const sha = "a".repeat(64);
    const first = importZenavoUsageSnapshot(db, payload, {
      batchSize: 2,
      payloadSha256: sha,
    });
    expect(first.status).toBe("completed");
    expect(first.runId).toBeGreaterThan(0);
    expect(first.payloadSha256).toBe(sha);
    expect(first.totalPoints).toBe(3);
    expect(first.insertedCount).toBe(3);
    expect(first.skippedDuplicateCount).toBe(0);

    const rows = db
      .query(
        `SELECT bucket_seconds, bucket_ts, bucket_iso, cpu_millicores, cpu_cores,
                memory_bytes, memory_mib, memory_mb, limit_memory_bytes, limit_cpus,
                raw_point_json
         FROM zenavo_usage_samples
         WHERE bucket_ts = ?
         ORDER BY bucket_seconds ASC`,
      )
      .all(tsAt(0));
    expect(rows.map((row) => Number(row.bucket_seconds))).toEqual([
      60, 180, 360,
    ]);
    expect(rows.every((row) => Number(row.bucket_ts) === tsAt(0))).toBe(true);
    const sixty = rows[0];
    expect(sixty.bucket_iso).toBe("2026-12-19T16:00:00.000Z");
    expect(Number(sixty.cpu_millicores)).toBe(120);
    expect(Number(sixty.cpu_cores)).toBe(0.12);
    expect(Number(sixty.memory_bytes)).toBe(40 * 1024 * 1024);
    expect(Number(sixty.memory_mib)).toBe(40);
    expect(Number(sixty.memory_mb)).toBeCloseTo(41.94304, 5);
    expect(Number(sixty.limit_memory_bytes)).toBe(256 * 1024 * 1024);
    expect(Number(sixty.limit_cpus)).toBe(1);
    expect(JSON.parse(sixty.raw_point_json)).toEqual([
      tsAt(0),
      120,
      40 * 1024 * 1024,
    ]);

    const run = db
      .query("SELECT * FROM zenavo_usage_import_runs WHERE id = ?")
      .get(first.runId);
    expect(run.status).toBe("completed");
    expect(run.payload_sha256).toBe(sha);
    expect(Number(run.inserted_count)).toBe(3);
    expect(Number(run.skipped_duplicate_count)).toBe(0);
    expect(Number(run.batch_size)).toBe(2);
    expect(Number(run.batch_count)).toBe(2);

    // FK ON DELETE RESTRICT blocks deleting a run referenced by samples.
    expect(() =>
      db
        .query("DELETE FROM zenavo_usage_import_runs WHERE id = ?")
        .run(first.runId),
    ).toThrow();

    // Re-importing the same snapshot inserts zero rows and skips all points.
    const second = importZenavoUsageSnapshot(db, payload, { batchSize: 2 });
    expect(second.runId).not.toBe(first.runId);
    expect(second.insertedCount).toBe(0);
    expect(second.skippedDuplicateCount).toBe(3);
    expect(second.totalPoints).toBe(3);
    expect(tableCounts(db)).toEqual({ runs: 2, samples: 3 });
    expect(
      db.query("SELECT COUNT(*) AS cnt FROM zenavo_usage_samples").get().cnt,
    ).toBe(3);
  });

  test("keeps existing values on duplicate primary keys without overwriting", () => {
    const db = getDb();
    const firstPayload = makeSnapshot();
    const first = importZenavoUsageSnapshot(db, firstPayload);
    expect(first.insertedCount).toBe(1);

    const secondPayload = makeSnapshot({
      series: [
        {
          requestedHours: 0.1,
          effectiveHours: 0.1,
          bucket_seconds: 60,
          points: [
            [tsAt(0), 999, 200 * 1024 * 1024],
            [tsAt(60), 222, 50 * 1024 * 1024],
          ],
        },
      ],
    });
    const second = importZenavoUsageSnapshot(db, secondPayload);
    expect(second.totalPoints).toBe(2);
    expect(second.insertedCount).toBe(1);
    expect(second.skippedDuplicateCount).toBe(1);

    const conflictRow = db
      .query(
        "SELECT cpu_millicores, memory_bytes, raw_point_json FROM zenavo_usage_samples WHERE bucket_ts = ?",
      )
      .get(tsAt(0));
    expect(Number(conflictRow.cpu_millicores)).toBe(100);
    expect(Number(conflictRow.memory_bytes)).toBe(16 * 1024 * 1024);
    expect(JSON.parse(conflictRow.raw_point_json)).toEqual([
      tsAt(0),
      100,
      16 * 1024 * 1024,
    ]);
    const newRow = db
      .query(
        "SELECT cpu_millicores, memory_bytes FROM zenavo_usage_samples WHERE bucket_ts = ?",
      )
      .get(tsAt(60));
    expect(Number(newRow.cpu_millicores)).toBe(222);

    // The conflict is surfaced as a reconciliation difference.
    const reconcile = reconcileUsageSnapshot(db, secondPayload);
    expect(reconcile.ok).toBe(false);
    expect(reconcile.unexplainedDiffCount).toBeGreaterThan(0);
    expect(reconcile.perGranularity[0].valueMismatchCount).toBe(1);
  });

  test("exposes a missing 16:04 bucket without inserting or zero-filling samples", () => {
    const db = getDb();
    const payload = makeSnapshot({
      series: [
        {
          requestedHours: 0.1,
          effectiveHours: 0.1,
          bucket_seconds: 60,
          points: [
            [tsAt(0), 100, 16 * 1024 * 1024],
            [tsAt(60), 110, 18 * 1024 * 1024],
            [tsAt(120), 120, 20 * 1024 * 1024],
            [tsAt(180), 130, 22 * 1024 * 1024],
            // 16:04 (tsAt(240)) intentionally missing.
            [tsAt(300), 150, 26 * 1024 * 1024],
          ],
        },
      ],
    });
    const result = importZenavoUsageSnapshot(db, payload);
    expect(result.totalPoints).toBe(5);
    expect(result.insertedCount).toBe(5);
    const gap = result.gaps.find((item) => item.bucketSeconds === 60);
    expect(gap.theoreticalWindowBuckets).toBe(6);
    expect(gap.expectedSpanBuckets).toBe(6);
    expect(gap.spanStartTs).toBe(tsAt(0));
    expect(gap.spanEndTs).toBe(tsAt(300));
    expect(gap.gapScope).toBe("observed_span");
    expect(gap.uncoveredNotice).toContain("首末实际样本");
    expect(gap.missingCount).toBe(1);
    expect(gap.missingTimestamps).toEqual([tsAt(240)]);
    expect(gap.missingTimestampsTruncated).toBe(false);
    expect(gap.missingTimestamps[0]).toBe(
      Date.parse("2026-12-19T16:04:00.000Z") / 1000,
    );

    const storedTimestamps = db
      .query("SELECT bucket_ts FROM zenavo_usage_samples ORDER BY bucket_ts")
      .all()
      .map((row) => Number(row.bucket_ts));
    expect(storedTimestamps).toHaveLength(5);
    expect(storedTimestamps).not.toContain(tsAt(240));
    expect(storedTimestamps).toEqual([
      tsAt(0),
      tsAt(60),
      tsAt(120),
      tsAt(180),
      tsAt(300),
    ]);

    const queried = queryZenavoUsage(db, {
      serviceId: "synthetic-service",
      bucketSeconds: "60",
    });
    expect(queried.summary.sampleCount).toBe(5);
    expect(queried.gaps).toHaveLength(1);
    expect(queried.gaps[0].missingCount).toBe(1);
    expect(queried.gaps[0].missingTimestamps).toEqual([tsAt(240)]);
  });

  test("clamps hours above 24 for reference metadata and caps missing timestamps at 200", () => {
    const db = getDb();
    const payload = makeSnapshot({
      capturedAt: "2026-12-19T16:00:00.000Z",
      series: [
        {
          requestedHours: 48,
          effectiveHours: 48,
          bucket_seconds: 360,
          points: [
            [BASE_TS, 10, 1024],
            [BASE_TS + 360 * 1000, 20, 2048],
          ],
        },
      ],
    });
    const result = importZenavoUsageSnapshot(db, payload, { dryRun: true });
    const gap = result.gaps[0];
    expect(gap.clampedHours).toBe(24);
    expect(gap.theoreticalWindowBuckets).toBe(240);
    expect(gap.expectedSpanBuckets).toBe(1001);
    expect(gap.missingCount).toBe(999);
    expect(gap.missingTimestamps).toHaveLength(200);
    expect(gap.missingTimestampsTruncated).toBe(true);
  });

  test("allows nullable resource limits and queries null instead of zero", () => {
    const db = getDb();

    const cpusNull = makeSnapshot({
      limits: { memory_mb: 256, cpus: null },
    });
    const validatedCpusNull = validateUsageSnapshot(cpusNull);
    expect(validatedCpusNull.limits).toEqual({
      memoryMb: 256,
      cpus: null,
      memoryBytes: 256 * 1024 * 1024,
    });
    const importedCpusNull = importZenavoUsageSnapshot(db, cpusNull);
    expect(importedCpusNull.status).toBe("completed");
    expect(importedCpusNull.limits.cpus).toBeNull();
    const reconcileCpusNull = reconcileUsageSnapshot(db, cpusNull);
    expect(reconcileCpusNull.ok).toBe(true);
    expect(reconcileCpusNull.unexplainedDiffCount).toBe(0);

    const rowCpusNull = db
      .query(
        "SELECT limit_memory_bytes, limit_cpus FROM zenavo_usage_samples WHERE service_id = ?",
      )
      .get("synthetic-service");
    expect(Number(rowCpusNull.limit_memory_bytes)).toBe(256 * 1024 * 1024);
    expect(rowCpusNull.limit_cpus).toBeNull();

    const queriedCpusNull = queryZenavoUsage(db, {
      serviceId: "synthetic-service",
      bucketSeconds: "60",
    });
    expect(queriedCpusNull.summary.limitCpus).toBeNull();
    expect(queriedCpusNull.summary.limitMemoryBytes).toBe(
      256 * 1024 * 1024,
    );
    expect(queriedCpusNull.samples[0].limitCpus).toBeNull();
    expect(queriedCpusNull.samples[0].limitMemoryBytes).toBe(
      256 * 1024 * 1024,
    );

    const bothNull = makeSnapshot({
      serviceId: "null-limits-service",
      limits: { memory_mb: null, cpus: null },
    });
    const validatedBothNull = validateUsageSnapshot(bothNull);
    expect(validatedBothNull.limits).toEqual({
      memoryMb: null,
      cpus: null,
      memoryBytes: null,
    });
    const importedBothNull = importZenavoUsageSnapshot(db, bothNull);
    expect(importedBothNull.status).toBe("completed");
    expect(importedBothNull.limits.memoryBytes).toBeNull();
    expect(reconcileUsageSnapshot(db, bothNull).unexplainedDiffCount).toBe(0);

    const rowBothNull = db
      .query(
        "SELECT limit_memory_bytes, limit_cpus FROM zenavo_usage_samples WHERE service_id = ?",
      )
      .get("null-limits-service");
    expect(rowBothNull.limit_memory_bytes).toBeNull();
    expect(rowBothNull.limit_cpus).toBeNull();

    const queriedBothNull = queryZenavoUsage(db, {
      serviceId: "null-limits-service",
      bucketSeconds: "60",
    });
    expect(queriedBothNull.summary.limitMemoryBytes).toBeNull();
    expect(queriedBothNull.summary.limitMemoryMib).toBeNull();
    expect(queriedBothNull.summary.limitCpus).toBeNull();
    expect(queriedBothNull.samples[0].limitMemoryBytes).toBeNull();
    expect(queriedBothNull.samples[0].limitCpus).toBeNull();

    const invalidLimits = [
      { memory_mb: 256, cpus: undefined },
      { memory_mb: 256, cpus: "1" },
      { memory_mb: 256, cpus: true },
      { memory_mb: 256, cpus: 0 },
      { memory_mb: 256, cpus: -1 },
      { memory_mb: 256, cpus: Number.NaN },
      { memory_mb: 256, cpus: Number.POSITIVE_INFINITY },
      { memory_mb: 0, cpus: 1 },
      { memory_mb: "256", cpus: 1 },
      { memory_mb: null },
      { memory_mb: 256, cpus: null, extra: 1 },
    ];
    for (const limits of invalidLimits) {
      const payload = makeSnapshot({ limits });
      expectZenavoError(
        () => validateUsageSnapshot(payload),
        "INVALID_SNAPSHOT",
      );
    }
  });

  test("computes gaps only between first and last observed samples", () => {
    const db = getDb();
    // Requested 24h / effective 24h but only the trailing 2h has contiguous samples.
    const trailingPoints = [];
    for (let i = 0; i < 20; i += 1) {
      trailingPoints.push([tsAt(i * 360), 10 + i, 1024 * (i + 1)]);
    }
    const trailing = importZenavoUsageSnapshot(
      db,
      makeSnapshot({
        serviceId: "trailing-service",
        series: [
          {
            requestedHours: 24,
            effectiveHours: 24,
            bucket_seconds: 360,
            points: trailingPoints,
          },
        ],
      }),
      { dryRun: true },
    );
    const trailingGap = trailing.gaps[0];
    expect(trailingGap.theoreticalWindowBuckets).toBe(240);
    expect(trailingGap.expectedSpanBuckets).toBe(20);
    expect(trailingGap.observedCount).toBe(20);
    expect(trailingGap.missingCount).toBe(0);
    expect(trailingGap.missingTimestamps).toEqual([]);
    expect(trailingGap.spanStartTs).toBe(tsAt(0));
    expect(trailingGap.spanEndTs).toBe(tsAt(19 * 360));

    // Single point -> no missing buckets regardless of requested window.
    const single = importZenavoUsageSnapshot(
      db,
      makeSnapshot({
        serviceId: "single-service",
        series: [
          {
            requestedHours: 24,
            effectiveHours: 24,
            bucket_seconds: 60,
            points: [[tsAt(0), 10, 1024]],
          },
        ],
      }),
      { dryRun: true },
    );
    expect(single.gaps[0].missingCount).toBe(0);
    expect(single.gaps[0].expectedSpanBuckets).toBe(1);

    // Empty series -> no missing buckets.
    const empty = importZenavoUsageSnapshot(
      db,
      makeSnapshot({
        serviceId: "empty-service",
        series: [
          {
            requestedHours: 24,
            effectiveHours: 24,
            bucket_seconds: 60,
            points: [],
          },
        ],
      }),
      { dryRun: true },
    );
    expect(empty.gaps[0].missingCount).toBe(0);
    expect(empty.gaps[0].observedCount).toBe(0);
    expect(empty.gaps[0].spanStartTs).toBeNull();
    expect(empty.gaps[0].spanEndTs).toBeNull();

    // Exact single and multi-bucket gaps between adjacent samples.
    const middle = importZenavoUsageSnapshot(
      db,
      makeSnapshot({
        serviceId: "middle-service",
        series: [
          {
            requestedHours: 1,
            effectiveHours: 1,
            bucket_seconds: 60,
            points: [
              [tsAt(0), 1, 1024],
              [tsAt(60), 2, 2048],
              // 120, 180, 240 missing between 60 and 300.
              [tsAt(300), 3, 3072],
              // 360 missing between 300 and 420.
              [tsAt(420), 4, 4096],
            ],
          },
        ],
      }),
      { dryRun: true },
    );
    const middleGap = middle.gaps[0];
    expect(middleGap.missingCount).toBe(4);
    expect(middleGap.expectedSpanBuckets).toBe(8);
    expect(middleGap.missingTimestamps).toEqual([
      tsAt(120),
      tsAt(180),
      tsAt(240),
      tsAt(360),
    ]);

    // Non-divisible timestamps use ceil((curr - prev) / bucketSeconds) - 1.
    const nonDivisible = importZenavoUsageSnapshot(
      db,
      makeSnapshot({
        serviceId: "nondivisible-service",
        series: [
          {
            requestedHours: 1,
            effectiveHours: 1,
            bucket_seconds: 360,
            points: [
              [tsAt(1), 1, 1024],
              [tsAt(1) + 360 * 3 + 17, 2, 2048],
            ],
          },
        ],
      }),
      { dryRun: true },
    );
    const nonDivisibleGap = nonDivisible.gaps[0];
    expect(nonDivisibleGap.missingCount).toBe(3);
    expect(nonDivisibleGap.expectedSpanBuckets).toBe(5);
    expect(nonDivisibleGap.missingTimestamps).toEqual([
      tsAt(1) + 360,
      tsAt(1) + 720,
      tsAt(1) + 1080,
    ]);

    // Huge span is counted arithmetically and only collects up to 200 timestamps.
    const huge = importZenavoUsageSnapshot(
      db,
      makeSnapshot({
        serviceId: "huge-service",
        series: [
          {
            requestedHours: 24,
            effectiveHours: 24,
            bucket_seconds: 60,
            points: [
              [BASE_TS, 1, 1024],
              [BASE_TS + 5000000 * 60, 2, 2048],
            ],
          },
        ],
      }),
      { dryRun: true },
    );
    const hugeGap = huge.gaps[0];
    expect(hugeGap.missingCount).toBe(4999999);
    expect(hugeGap.expectedSpanBuckets).toBe(5000001);
    expect(hugeGap.missingTimestamps).toHaveLength(200);
    expect(hugeGap.missingTimestampsTruncated).toBe(true);
    expect(hugeGap.missingTimestamps[0]).toBe(BASE_TS + 60);
    expect(hugeGap.missingTimestamps[199]).toBe(BASE_TS + 200 * 60);
  });

  test("query gaps follow from/to whereSql filters and work without a meta run", () => {
    const db = getDb();
    importZenavoUsageSnapshot(
      db,
      makeSnapshot({
        serviceId: "filter-gap-service",
        series: [
          {
            requestedHours: 1,
            effectiveHours: 1,
            bucket_seconds: 60,
            points: [
              [tsAt(0), 10, 1024],
              [tsAt(60), 11, 2048],
              // 120 missing
              [tsAt(180), 12, 3072],
              // 240, 300 missing
              [tsAt(360), 13, 4096],
            ],
          },
        ],
      }),
    );

    const all = queryZenavoUsage(db, {
      serviceId: "filter-gap-service",
      bucketSeconds: "60",
    });
    expect(all.gaps[0].missingCount).toBe(3);
    expect(all.gaps[0].missingTimestamps).toEqual([
      tsAt(120),
      tsAt(240),
      tsAt(300),
    ]);
    expect(all.gaps[0].runId).not.toBeNull();
    expect(all.gaps[0].requestedHours).toBe(1);

    const filtered = queryZenavoUsage(db, {
      serviceId: "filter-gap-service",
      bucketSeconds: "60",
      from: String(tsAt(180)),
      to: String(tsAt(360)),
    });
    expect(filtered.summary.sampleCount).toBe(2);
    expect(filtered.gaps[0].spanStartTs).toBe(tsAt(180));
    expect(filtered.gaps[0].spanEndTs).toBe(tsAt(360));
    expect(filtered.gaps[0].observedCount).toBe(2);
    expect(filtered.gaps[0].missingCount).toBe(2);
    expect(filtered.gaps[0].missingTimestamps).toEqual([tsAt(240), tsAt(300)]);

    const narrow = queryZenavoUsage(db, {
      serviceId: "filter-gap-service",
      bucketSeconds: "60",
      from: String(tsAt(60)),
      to: String(tsAt(180)),
    });
    expect(narrow.gaps[0].spanStartTs).toBe(tsAt(60));
    expect(narrow.gaps[0].spanEndTs).toBe(tsAt(180));
    expect(narrow.gaps[0].missingCount).toBe(1);
    expect(narrow.gaps[0].missingTimestamps).toEqual([tsAt(120)]);

    // Simulate a legacy/foreign run without series metadata for this granularity.
    db.query(
      "UPDATE zenavo_usage_import_runs SET series_meta_json = '[]' WHERE project_id = ? AND service_id = ?",
    ).run("synthetic-project", "filter-gap-service");
    const noMeta = queryZenavoUsage(db, {
      serviceId: "filter-gap-service",
      bucketSeconds: "60",
    });
    expect(noMeta.gaps).toHaveLength(1);
    expect(noMeta.gaps[0].missingCount).toBe(3);
    expect(noMeta.gaps[0].requestedHours).toBeNull();
    expect(noMeta.gaps[0].effectiveHours).toBeNull();
    expect(noMeta.gaps[0].clampedHours).toBeNull();
    expect(noMeta.gaps[0].theoreticalWindowBuckets).toBeNull();
    expect(noMeta.gaps[0].runId).toBeNull();
    expect(noMeta.gaps[0].capturedAt).toBeNull();
  });

  test("reconcile distinguishes same-value and conflicting duplicate points in one snapshot", () => {
    const db = getDb();
    const sameValueSnapshot = makeSnapshot({
      serviceId: "dup-same-service",
      series: [
        {
          requestedHours: 0.1,
          effectiveHours: 0.1,
          bucket_seconds: 60,
          points: [
            [tsAt(0), 100, 16 * 1024 * 1024],
            [tsAt(0), 100, 16 * 1024 * 1024],
            [tsAt(60), 200, 32 * 1024 * 1024],
          ],
        },
      ],
    });
    const sameImport = importZenavoUsageSnapshot(db, sameValueSnapshot);
    expect(sameImport.insertedCount).toBe(2);
    expect(sameImport.skippedDuplicateCount).toBe(1);
    const sameReconcile = reconcileUsageSnapshot(db, sameValueSnapshot);
    expect(sameReconcile.ok).toBe(true);
    expect(sameReconcile.unexplainedDiffCount).toBe(0);
    expect(sameReconcile.explainedDiffCount).toBe(1);
    expect(sameReconcile.perGranularity[0].duplicatePointsInSnapshot).toBe(1);
    expect(sameReconcile.perGranularity[0].valueMismatchCount).toBe(0);

    const conflictSnapshot = makeSnapshot({
      serviceId: "dup-conflict-service",
      series: [
        {
          requestedHours: 0.1,
          effectiveHours: 0.1,
          bucket_seconds: 60,
          points: [
            [tsAt(0), 100, 16 * 1024 * 1024],
            [tsAt(0), 999, 16 * 1024 * 1024],
            [tsAt(60), 200, 32 * 1024 * 1024],
          ],
        },
      ],
    });
    const conflictImport = importZenavoUsageSnapshot(db, conflictSnapshot);
    expect(conflictImport.insertedCount).toBe(2);
    expect(conflictImport.skippedDuplicateCount).toBe(1);
    const conflictReconcile = reconcileUsageSnapshot(db, conflictSnapshot);
    expect(conflictReconcile.ok).toBe(false);
    expect(conflictReconcile.explainedDiffCount).toBe(0);
    expect(conflictReconcile.unexplainedDiffCount).toBeGreaterThan(0);
    expect(conflictReconcile.perGranularity[0].duplicatePointsInSnapshot).toBe(
      0,
    );
    expect(
      conflictReconcile.perGranularity[0].duplicateValueMismatchCount,
    ).toBe(1);
    expect(conflictReconcile.perGranularity[0].valueMismatchCount).toBe(1);
  });

  test("CLI exits 4 when a single snapshot contains conflicting duplicate points", () => {
    const cliPath = path.resolve(import.meta.dir, "../scripts/import-zenavo-usage.mjs");
    const cliDataDir = path.join(tmpDir, "cli-dup-conflict-data");
    const snapshotPath = path.join(tmpDir, "synthetic-dup-conflict.json");
    const payload = makeSnapshot({
      series: [
        {
          requestedHours: 0.1,
          effectiveHours: 0.1,
          bucket_seconds: 60,
          points: [
            [tsAt(0), 100, 16 * 1024 * 1024],
            [tsAt(60), 200, 32 * 1024 * 1024],
            [tsAt(60), 999, 32 * 1024 * 1024],
          ],
        },
      ],
    });
    fs.writeFileSync(snapshotPath, JSON.stringify(payload));
    const proc = Bun.spawnSync(
      ["bun", cliPath, "--file", snapshotPath, "--reconcile-only"],
      {
        cwd: path.resolve(import.meta.dir, ".."),
        env: { ...process.env, DATA_DIR: cliDataDir },
      },
    );
    // Reconcile-only against a fresh DB has missingInDb > 0 as well; import once first.
    expect(proc.exitCode).toBe(4);
    const importProc = Bun.spawnSync(["bun", cliPath, "--file", snapshotPath], {
      cwd: path.resolve(import.meta.dir, ".."),
      env: { ...process.env, DATA_DIR: cliDataDir },
    });
    expect(importProc.exitCode).toBe(4);
    const importJson = JSON.parse(importProc.stdout.toString());
    expect(importJson.reconcile.ok).toBe(false);
    expect(importJson.reconcile.unexplainedDiffCount).toBeGreaterThan(0);
    expect(
      importJson.reconcile.perGranularity[0].duplicateValueMismatchCount,
    ).toBe(1);
  });

  test("CLI help documents single-snapshot 1:1 reconciliation scope", () => {
    const cliPath = path.resolve(import.meta.dir, "../scripts/import-zenavo-usage.mjs");
    const proc = Bun.spawnSync(["bun", cliPath, "--help"], {
      cwd: path.resolve(import.meta.dir, ".."),
    });
    expect(proc.exitCode).toBe(0);
    const helpText = proc.stdout.toString();
    expect(helpText).toContain("1:1");
    expect(helpText).toContain("incremental");
  });

  test("recursively rejects sensitive keys and writes nothing", () => {
    const db = getDb();
    const sensitiveKeys = [
      "cookie",
      "Cookie",
      "authorization",
      "token",
      "access_token",
      "env",
      "envVars",
      "variables",
      "client_secret",
      "password",
    ];
    for (const key of sensitiveKeys) {
      const payload = makeSnapshot();
      payload.extraMetadata = { nested: { [key]: "redacted-fixture-value" } };
      const error = expectZenavoError(
        () => importZenavoUsageSnapshot(db, payload),
        "SENSITIVE_FIELD",
      );
      expect(error.message).not.toContain("redacted-fixture-value");
    }

    // Sensitive key inside an otherwise valid schema object / nested array.
    const nestedPayload = makeSnapshot();
    nestedPayload.series[0].points = [];
    nestedPayload.limits = {
      ...nestedPayload.limits,
      nestedObjects: [{ authorizationHeader: "redacted-fixture-value" }],
    };
    expectZenavoError(
      () => validateUsageSnapshot(nestedPayload),
      "SENSITIVE_FIELD",
    );

    expect(tableCounts(db)).toEqual({ runs: 0, samples: 0 });
  });

  test("rejects invalid points with zero writes (no silent row dropping)", () => {
    const db = getDb();
    const invalidPoints = [
      [tsAt(0), 100],
      [tsAt(0), 100, 1024, 1],
      ["1766102400", 100, 1024],
      [1577836800, 100, 1024],
      [tsAt(0), -1, 1024],
      [tsAt(0), 1.5, 1024],
      [tsAt(0), Number.MAX_SAFE_INTEGER + 1, 1024],
      ["100", 100, 1024],
      [tsAt(0), 100, -1],
      [tsAt(0), 100, 2.5],
      [tsAt(0), 100, Number.MAX_SAFE_INTEGER + 1],
      [tsAt(0), 100, "1024"],
    ];
    for (const invalidPoint of invalidPoints) {
      const payload = makeSnapshot({
        series: [
          {
            requestedHours: 0.1,
            effectiveHours: 0.1,
            bucket_seconds: 60,
            points: [
              [tsAt(0), 10, 1024], // valid point must not be written either
              invalidPoint,
            ],
          },
        ],
      });
      expectZenavoError(
        () => importZenavoUsageSnapshot(db, payload),
        "INVALID_SAMPLE",
      );
      expect(tableCounts(db)).toEqual({ runs: 0, samples: 0 });
    }
  });

  test("supports dry-run without writing and reports planned inserts", () => {
    const db = getDb();
    const payload = makeFullSnapshot();
    const dryRun = importZenavoUsageSnapshot(db, payload, {
      dryRun: true,
      batchSize: 2,
    });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.runId).toBeNull();
    expect(dryRun.status).toBe("dry_run");
    expect(dryRun.totalPoints).toBe(6);
    expect(dryRun.insertedCount).toBe(6);
    expect(dryRun.skippedDuplicateCount).toBe(0);
    expect(dryRun.perGranularity[0].insertedCount).toBe(6);
    expect(tableCounts(db)).toEqual({ runs: 0, samples: 0 });

    const imported = importZenavoUsageSnapshot(db, payload, { batchSize: 2 });
    expect(imported.insertedCount).toBe(6);
    const secondDryRun = importZenavoUsageSnapshot(db, payload, {
      dryRun: true,
    });
    expect(secondDryRun.insertedCount).toBe(0);
    expect(secondDryRun.skippedDuplicateCount).toBe(6);
    expect(tableCounts(db)).toEqual({ runs: 1, samples: 6 });
  });

  test("keeps committed batches after a failure and allows rerunning the same snapshot", () => {
    const db = getDb();
    const payload = makeFullSnapshot();
    const blockTs = tsAt(120); // first row of batch 2 when batchSize = 2
    db.exec(
      `CREATE TRIGGER synthetic_fail_batch
       BEFORE INSERT ON zenavo_usage_samples
       WHEN NEW.bucket_ts = ${blockTs}
       BEGIN
         SELECT RAISE(ABORT, 'synthetic batch failure');
       END;`,
    );

    let failure = null;
    try {
      importZenavoUsageSnapshot(db, payload, { batchSize: 2 });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeTruthy();
    expect(failure.runId).toBeGreaterThan(0);

    const failedRun = db
      .query("SELECT * FROM zenavo_usage_import_runs WHERE id = ?")
      .get(failure.runId);
    expect(failedRun.status).toBe("failed");
    expect(Number(failedRun.inserted_count)).toBe(2);
    expect(Number(failedRun.skipped_duplicate_count)).toBe(0);
    expect(failedRun.error_message).toContain("synthetic batch failure");
    const partial = db
      .query("SELECT bucket_ts FROM zenavo_usage_samples ORDER BY bucket_ts")
      .all()
      .map((row) => Number(row.bucket_ts));
    expect(partial).toEqual([tsAt(0), tsAt(60)]);

    db.exec("DROP TRIGGER synthetic_fail_batch");
    const rerun = importZenavoUsageSnapshot(db, payload, { batchSize: 2 });
    expect(rerun.status).toBe("completed");
    expect(rerun.totalPoints).toBe(6);
    expect(rerun.insertedCount).toBe(4);
    expect(rerun.skippedDuplicateCount).toBe(2);
    expect(tableCounts(db)).toEqual({ runs: 2, samples: 6 });

    const reconcile = reconcileUsageSnapshot(db, payload);
    expect(reconcile.ok).toBe(true);
    expect(reconcile.unexplainedDiffCount).toBe(0);
  });

  test("reconciles counts, min/max, sums and extremes and reports unexplained diffs", () => {
    const db = getDb();
    const payload = makeFullSnapshot();
    importZenavoUsageSnapshot(db, payload, { batchSize: 3 });
    const clean = reconcileUsageSnapshot(db, payload);
    expect(clean.ok).toBe(true);
    expect(clean.unexplainedDiffCount).toBe(0);
    expect(clean.perGranularity[0].dbRowCount).toBe(6);
    expect(clean.perGranularity[0].metrics.count.ok).toBe(true);
    expect(clean.perGranularity[0].metrics.sumCpuMillicores.snapshot).toBe(1350);
    expect(clean.perGranularity[0].metrics.sumMemoryBytes.snapshot).toBe(
      (16 + 32 + 48 + 20 + 40 + 64) * 1024 * 1024,
    );
    expect(clean.perGranularity[0].metrics.minTs.snapshot).toBe(tsAt(0));
    expect(clean.perGranularity[0].metrics.maxTs.snapshot).toBe(tsAt(300));
    expect(clean.perGranularity[0].metrics.maxCpuMillicores.snapshot).toBe(350);

    db.query(
      "UPDATE zenavo_usage_samples SET cpu_millicores = cpu_millicores + 7 WHERE bucket_ts = ?",
    ).run(tsAt(0));
    const changed = reconcileUsageSnapshot(db, payload);
    expect(changed.ok).toBe(false);
    expect(changed.unexplainedDiffCount).toBeGreaterThan(0);
    expect(changed.perGranularity[0].valueMismatchCount).toBe(1);
    expect(changed.perGranularity[0].metrics.sumCpuMillicores.ok).toBe(false);

    db.query("DELETE FROM zenavo_usage_samples WHERE bucket_ts = ?").run(tsAt(60));
    const missing = reconcileUsageSnapshot(db, payload);
    expect(missing.perGranularity[0].missingInDb).toBe(1);

    const runId = Number(
      db
        .query("SELECT id FROM zenavo_usage_import_runs ORDER BY id ASC LIMIT 1")
        .get().id,
    );
    db.query(
      `INSERT INTO zenavo_usage_samples (
         project_id, service_id, service_name, run_id, bucket_seconds, bucket_ts,
         bucket_iso, cpu_millicores, cpu_cores, memory_bytes, memory_mib, memory_mb,
         limit_memory_bytes, limit_cpus, requested_hours, effective_hours,
         raw_point_json, imported_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "synthetic-project",
      "synthetic-service",
      "Synthetic Service",
      runId,
      60,
      tsAt(360),
      new Date(tsAt(360) * 1000).toISOString(),
      1,
      0.001,
      1024,
      1024 / (1024 * 1024),
      1024 / 1e6,
      256 * 1024 * 1024,
      1,
      0.1,
      0.1,
      JSON.stringify([tsAt(360), 1, 1024]),
      Date.now(),
    );
    const extra = reconcileUsageSnapshot(db, payload);
    expect(extra.perGranularity[0].extraInDb).toBe(1);
    expect(extra.unexplainedDiffCount).toBeGreaterThan(0);
  });

  test("validates query params and returns services, summary, gaps, batches, samples and chart points", () => {
    const db = getDb();
    importZenavoUsageSnapshot(db, makeFullSnapshot(), { batchSize: 4 });

    const data = queryZenavoUsage(db, {});
    expect(data.services).toHaveLength(1);
    expect(data.services[0].serviceId).toBe("synthetic-service");
    expect(data.services[0].granularities).toEqual([60]);
    expect(data.selected.bucketSeconds).toBe(60);
    expect(data.summary.hasData).toBe(true);
    expect(data.summary.sampleCount).toBe(6);
    expect(data.summary.maxCpuMillicores).toBe(350);
    expect(data.summary.limitMemoryBytes).toBe(256 * 1024 * 1024);
    expect(data.pagination).toMatchObject({
      page: 1,
      pageSize: 50,
      total: 6,
      totalPages: 1,
    });
    expect(data.samples).toHaveLength(6);
    expect(data.samples[0].bucketTs).toBe(tsAt(300));
    expect(data.samples[0].bucketIso).toBe("2026-12-19T16:05:00.000Z");
    expect(data.samples[0].cpuMillicores).toBe(350);
    expect(data.samples[0].cpuCores).toBe(0.35);
    expect(data.samples[0].memoryBytes).toBe(64 * 1024 * 1024);
    expect(data.samples[0].memoryMib).toBe(64);
    expect(JSON.parse(data.samples[0].rawPointJson)).toEqual([
      tsAt(300),
      350,
      64 * 1024 * 1024,
    ]);
    expect(data.chartPoints).toHaveLength(6);
    expect(data.chartPoints[0].ts).toBe(tsAt(0));
    expect(data.chartPoints[5].ts).toBe(tsAt(300));
    expect(data.batches).toHaveLength(1);
    expect(data.runs).toHaveLength(1);
    expect(data.gaps[0].missingCount).toBe(0);

    const pageTwo = queryZenavoUsage(db, {
      serviceId: "synthetic-service",
      bucketSeconds: "60",
      page: "2",
      pageSize: "2",
    });
    expect(pageTwo.samples.map((sample) => sample.bucketTs)).toEqual([
      tsAt(180),
      tsAt(120),
    ]);
    expect(pageTwo.pagination).toMatchObject({
      page: 2,
      pageSize: 2,
      total: 6,
      totalPages: 3,
      hasPrev: true,
      hasNext: true,
    });

    const filtered = queryZenavoUsage(db, {
      from: "2026-12-19T16:01:00Z",
      to: String(tsAt(180)),
    });
    expect(filtered.summary.sampleCount).toBe(3);
    expect(filtered.samples.map((sample) => sample.bucketTs)).toEqual([
      tsAt(180),
      tsAt(120),
      tsAt(60),
    ]);

    const invalidParams = [
      { bucketSeconds: "45" },
      { bucketSeconds: "abc" },
      { page: "0" },
      { page: "1.5" },
      { pageSize: "501" },
      { pageSize: "-1" },
      { from: "not-a-time" },
      { from: "2026-02-31T00:00:00Z" },
      { to: "2026-12-19T25:00:00Z" },
      { from: "2026-12-19T16:05:00Z", to: "2026-12-19T16:00:00Z" },
      { serviceId: "" },
      { serviceId: "bad\u0000service" },
    ];
    for (const params of invalidParams) {
      expectZenavoError(
        () => queryZenavoUsage(db, params),
        "INVALID_QUERY_PARAM",
      );
    }
    expect(() => parseUsageQueryParams({ page: "0" })).toThrow(
      ZenavoUsageError,
    );
  });

  test("admin usage API route exports GET only and enforces auth gate", async () => {
    const routeModule = await import("../app/api/admin/usage/route.js");
    const httpMethods = Object.keys(routeModule).filter((name) =>
      ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(name),
    );
    expect(httpMethods).toEqual(["GET"]);
    const response = await routeModule.GET(
      new NextRequest("http://localhost:3000/api/admin/usage?bucketSeconds=60"),
    );
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.error).toBeTruthy();
  });

  test("CLI supports import, VACUUM INTO backup integrity check, reconcile-only and exit codes", () => {
    const cliPath = path.resolve(import.meta.dir, "../scripts/import-zenavo-usage.mjs");
    const cliDataDir = path.join(tmpDir, "cli-data");
    const snapshotPath = path.join(tmpDir, "synthetic-snapshot.json");
    const backupPath = path.join(tmpDir, "synthetic-backup.db");
    fs.writeFileSync(snapshotPath, JSON.stringify(makeFullSnapshot()));

    const runCli = (args, dataDir = cliDataDir) => {
      const proc = Bun.spawnSync(["bun", cliPath, ...args], {
        cwd: path.resolve(import.meta.dir, ".."),
        env: { ...process.env, DATA_DIR: dataDir },
      });
      return {
        exitCode: proc.exitCode,
        stdout: proc.stdout.toString(),
        stderr: proc.stderr.toString(),
      };
    };

    const imported = runCli([
      "--file",
      snapshotPath,
      "--batch-size",
      "2",
      "--backup-to",
      backupPath,
    ]);
    expect(imported.exitCode).toBe(0);
    const importJson = JSON.parse(imported.stdout);
    expect(importJson.ok).toBe(true);
    expect(importJson.mode).toBe("import");
    expect(importJson.import.insertedCount).toBe(6);
    expect(importJson.import.totalPoints).toBe(6);
    expect(importJson.reconcile.unexplainedDiffCount).toBe(0);
    expect(importJson.backup.integrityCheck).toBe("ok");
    expect(fs.existsSync(backupPath)).toBe(true);

    const backupDb = new Database(backupPath, { readonly: true });
    try {
      const integrity = backupDb.query("PRAGMA integrity_check").all();
      expect(Object.values(integrity[0])[0]).toBe("ok");
      // Backup is a pre-import snapshot of the database.
      expect(
        Number(
          backupDb
            .query("SELECT COUNT(*) AS cnt FROM zenavo_usage_samples")
            .get().cnt,
        ),
      ).toBe(0);
      expect(
        Number(
          backupDb
            .query("SELECT COUNT(*) AS cnt FROM zenavo_usage_import_runs")
            .get().cnt,
        ),
      ).toBe(0);
    } finally {
      backupDb.close();
    }

    // Dry-run writes no new rows and exits 0.
    const dryRun = runCli(["--file", snapshotPath, "--dry-run", "--batch-size", "2"]);
    expect(dryRun.exitCode).toBe(0);
    const dryRunJson = JSON.parse(dryRun.stdout);
    expect(dryRunJson.import.dryRun).toBe(true);
    expect(dryRunJson.import.insertedCount).toBe(0);
    expect(dryRunJson.import.skippedDuplicateCount).toBe(6);

    const reconcileOnly = runCli(["--file", snapshotPath, "--reconcile-only"]);
    expect(reconcileOnly.exitCode).toBe(0);
    const reconcileJson = JSON.parse(reconcileOnly.stdout);
    expect(reconcileJson.mode).toBe("reconcile-only");
    expect(reconcileJson.reconcile.unexplainedDiffCount).toBe(0);

    // Tamper with the imported database and expect reconcile exit code 4.
    const mainDbPath = path.join(cliDataDir, "nexttv.db");
    const tamperDb = new Database(mainDbPath);
    try {
      tamperDb
        .query(
          "UPDATE zenavo_usage_samples SET cpu_millicores = cpu_millicores + 1 WHERE bucket_ts = ?",
        )
        .run(tsAt(0));
    } finally {
      tamperDb.close();
    }
    const diffRun = runCli(["--file", snapshotPath, "--reconcile-only"]);
    expect(diffRun.exitCode).toBe(4);
    const diffJson = JSON.parse(diffRun.stdout);
    expect(diffJson.ok).toBe(false);
    expect(diffJson.reconcile.unexplainedDiffCount).toBeGreaterThan(0);

    // Exit code 2: invalid arguments.
    const missingFile = runCli([]);
    expect(missingFile.exitCode).toBe(2);
    const missingJson = JSON.parse(missingFile.stderr);
    expect(missingJson.error.code).toBe("INVALID_ARGUMENT");

    // Exit code 2: sensitive field rejected without touching the database.
    const sensitivePath = path.join(tmpDir, "synthetic-sensitive.json");
    const sensitivePayload = makeFullSnapshot();
    sensitivePayload.extra = { cookie: "redacted-fixture-value" };
    fs.writeFileSync(sensitivePath, JSON.stringify(sensitivePayload));
    const sensitiveDataDir = path.join(tmpDir, "cli-sensitive-data");
    const sensitiveRun = runCli(["--file", sensitivePath], sensitiveDataDir);
    expect(sensitiveRun.exitCode).toBe(2);
    const sensitiveJson = JSON.parse(sensitiveRun.stderr);
    expect(sensitiveJson.error.code).toBe("SENSITIVE_FIELD");
    expect(sensitiveRun.stderr).not.toContain("redacted-fixture-value");
    expect(fs.existsSync(path.join(sensitiveDataDir, "nexttv.db"))).toBe(false);

    // Exit code 3: invalid sample rejected without touching the database.
    const invalidPath = path.join(tmpDir, "synthetic-invalid.json");
    const invalidPayload = makeFullSnapshot();
    invalidPayload.series[0].points.push([tsAt(360), -5, 1024]);
    fs.writeFileSync(invalidPath, JSON.stringify(invalidPayload));
    const invalidDataDir = path.join(tmpDir, "cli-invalid-data");
    const invalidRun = runCli(["--file", invalidPath], invalidDataDir);
    expect(invalidRun.exitCode).toBe(3);
    const invalidJson = JSON.parse(invalidRun.stderr);
    expect(invalidJson.error.code).toBe("INVALID_SAMPLE");
    expect(fs.existsSync(path.join(invalidDataDir, "nexttv.db"))).toBe(false);
  });
});
