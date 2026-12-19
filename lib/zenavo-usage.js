import crypto from "node:crypto";

export const ZENAVO_USAGE_SCHEMA_VERSION = 1;
export const DEFAULT_IMPORT_BATCH_SIZE = 200;
export const MIN_IMPORT_BATCH_SIZE = 1;
export const MAX_IMPORT_BATCH_SIZE = 1000;
export const MAX_MISSING_TIMESTAMPS = 200;
export const MAX_USAGE_HOURS = 24;
export const MIN_VALID_POINT_TS_EXCLUSIVE = 1577836800;
export const MAX_VALID_POINT_TS = Math.floor(8640000000000000 / 1000);
export const SUPPORTED_USAGE_BUCKET_SECONDS = Object.freeze([60, 180, 360]);
export const SENSITIVE_SNAPSHOT_KEYS = Object.freeze([
  "cookie",
  "authorization",
  "token",
  "env",
  "variables",
  "secret",
  "password",
]);
export const DEFAULT_QUERY_PAGE_SIZE = 50;
export const MAX_QUERY_PAGE_SIZE = 500;
export const MAX_CHART_POINTS = 5000;
export const GAP_UNCOVERED_NOTICE =
  "缺口只统计首末实际样本之间相邻样本的间隔；首尾未返回样本的原因无法从 Usage 接口判定；缺失桶不补零、不插值。";

const SNAPSHOT_TOP_KEYS = [
  "schemaVersion",
  "capturedAt",
  "projectId",
  "serviceId",
  "serviceName",
  "limits",
  "series",
];
const SNAPSHOT_LIMIT_KEYS = ["memory_mb", "cpus"];
const SNAPSHOT_SERIES_KEYS = [
  "requestedHours",
  "effectiveHours",
  "bucket_seconds",
  "points",
];
const RECONCILE_METRICS = [
  "count",
  "minTs",
  "maxTs",
  "sumCpuMillicores",
  "sumMemoryBytes",
  "minCpuMillicores",
  "maxCpuMillicores",
  "minMemoryBytes",
  "maxMemoryBytes",
];

export class ZenavoUsageError extends Error {
  constructor(message, code = "ZENAVO_USAGE_ERROR", details = undefined) {
    super(message);
    this.name = "ZenavoUsageError";
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function validationError(message, code = "INVALID_SNAPSHOT") {
  throw new ZenavoUsageError(message, code);
}

function queryParamError(message) {
  throw new ZenavoUsageError(message, "INVALID_QUERY_PARAM");
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

const ISO_CALENDAR_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|([+-])(\d{2}):?(\d{2}))?)?$/;

function isValidIsoCalendarString(value) {
  const match = ISO_CALENDAR_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > maxDay) return false;
  if (match[4] !== undefined) {
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = match[6] === undefined ? 0 : Number(match[6]);
    if (hour > 23 || minute > 59 || second > 59) return false;
    if (match[7] !== undefined) {
      const offsetHour = Number(match[8]);
      const offsetMinute = Number(match[9]);
      if (offsetHour > 23 || offsetMinute > 59) return false;
    }
  }
  return true;
}

function assertNoSensitiveKeys(value, path = "$") {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoSensitiveKeys(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    const normalizedKey = key.toLowerCase();
    for (const word of SENSITIVE_SNAPSHOT_KEYS) {
      if (normalizedKey.includes(word)) {
        validationError(
          `快照包含敏感字段，已拒绝导入：${path}.${key}`,
          "SENSITIVE_FIELD",
        );
      }
    }
    assertNoSensitiveKeys(value[key], `${path}.${key}`);
  }
}

function assertExactKeys(obj, allowedKeys, path) {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.includes(key)) {
      validationError(`快照包含不支持的字段：${path}.${key}`, "INVALID_SNAPSHOT");
    }
  }
  for (const key of allowedKeys) {
    if (!hasOwn(obj, key)) {
      validationError(`快照缺少字段：${path}.${key}`, "INVALID_SNAPSHOT");
    }
  }
}

function validateString(value, path, { min = 1, max = 256, allowControl = false } = {}) {
  if (typeof value !== "string") {
    validationError(`${path} 必须为字符串`, "INVALID_SNAPSHOT");
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    validationError(`${path} 长度无效`, "INVALID_SNAPSHOT");
  }
  if (!allowControl && /[\u0000-\u001f\u007f]/.test(trimmed)) {
    validationError(`${path} 包含非法控制字符`, "INVALID_SNAPSHOT");
  }
  return trimmed;
}

function validateFinitePositiveNumber(value, path) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    validationError(`${path} 必须为正数`, "INVALID_SNAPSHOT");
  }
  return value;
}

function validateNullableFinitePositiveNumber(value, path) {
  if (value === null) return null;
  return validateFinitePositiveNumber(value, path);
}

function validatePoint(point, seriesIndex, pointIndex) {
  const path = `$.series[${seriesIndex}].points[${pointIndex}]`;
  if (!Array.isArray(point) || point.length !== 3) {
    validationError(
      `非法样本点（必须为 [ts, cpuMillicores, memoryBytes]）：${path}`,
      "INVALID_SAMPLE",
    );
  }
  const [ts, cpuMillicores, memoryBytes] = point;
  if (
    !Number.isSafeInteger(ts) ||
    ts <= MIN_VALID_POINT_TS_EXCLUSIVE ||
    ts > MAX_VALID_POINT_TS
  ) {
    validationError(`非法样本时间戳：${path}`, "INVALID_SAMPLE");
  }
  if (!Number.isSafeInteger(cpuMillicores) || cpuMillicores < 0) {
    validationError(`非法样本 CPU 值：${path}`, "INVALID_SAMPLE");
  }
  if (!Number.isSafeInteger(memoryBytes) || memoryBytes < 0) {
    validationError(`非法样本内存值：${path}`, "INVALID_SAMPLE");
  }
  return { ts, cpuMillicores, memoryBytes };
}

export function validateUsageSnapshot(payload) {
  if (!isPlainObject(payload)) {
    validationError("快照根节点必须为对象", "INVALID_SNAPSHOT");
  }

  // Reject sensitive keys anywhere in the payload before any structural checks.
  assertNoSensitiveKeys(payload);
  assertExactKeys(payload, SNAPSHOT_TOP_KEYS, "$");

  if (payload.schemaVersion !== ZENAVO_USAGE_SCHEMA_VERSION) {
    validationError(
      `不支持的 schemaVersion：仅支持 ${ZENAVO_USAGE_SCHEMA_VERSION}`,
      "INVALID_SNAPSHOT",
    );
  }

  const capturedAtRaw = validateString(payload.capturedAt, "$.capturedAt", {
    min: 10,
    max: 64,
  });
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(capturedAtRaw)) {
    validationError("$.capturedAt 必须为 ISO8601 时间", "INVALID_SNAPSHOT");
  }
  if (!isValidIsoCalendarString(capturedAtRaw)) {
    validationError("$.capturedAt 不是有效时间", "INVALID_SNAPSHOT");
  }
  const capturedMs = Date.parse(capturedAtRaw);
  if (!Number.isFinite(capturedMs)) {
    validationError("$.capturedAt 不是有效时间", "INVALID_SNAPSHOT");
  }
  const capturedAt = new Date(capturedMs).toISOString();
  const capturedAtUnix = Math.floor(capturedMs / 1000);

  const projectId = validateString(payload.projectId, "$.projectId", {
    min: 1,
    max: 128,
  });
  const serviceId = validateString(payload.serviceId, "$.serviceId", {
    min: 1,
    max: 128,
  });
  const serviceName = validateString(payload.serviceName, "$.serviceName", {
    min: 0,
    max: 200,
  });

  if (!isPlainObject(payload.limits)) {
    validationError("$.limits 必须为对象", "INVALID_SNAPSHOT");
  }
  assertExactKeys(payload.limits, SNAPSHOT_LIMIT_KEYS, "$.limits");
  const memoryMb = validateNullableFinitePositiveNumber(
    payload.limits.memory_mb,
    "$.limits.memory_mb",
  );
  const cpus = validateNullableFinitePositiveNumber(
    payload.limits.cpus,
    "$.limits.cpus",
  );
  const memoryBytes =
    memoryMb === null ? null : Math.round(memoryMb * 1024 * 1024);
  if (
    memoryBytes !== null &&
    (!Number.isSafeInteger(memoryBytes) || memoryBytes <= 0)
  ) {
    validationError("$.limits.memory_mb 超出可表示范围", "INVALID_SNAPSHOT");
  }

  if (!Array.isArray(payload.series)) {
    validationError("$.series 必须为数组", "INVALID_SNAPSHOT");
  }

  const seenBucketSeconds = new Set();
  const series = payload.series.map((rawSeries, seriesIndex) => {
    const path = `$.series[${seriesIndex}]`;
    if (!isPlainObject(rawSeries)) {
      validationError(`${path} 必须为对象`, "INVALID_SNAPSHOT");
    }
    assertExactKeys(rawSeries, SNAPSHOT_SERIES_KEYS, path);
    const requestedHours = validateFinitePositiveNumber(
      rawSeries.requestedHours,
      `${path}.requestedHours`,
    );
    const effectiveHours = validateFinitePositiveNumber(
      rawSeries.effectiveHours,
      `${path}.effectiveHours`,
    );
    const bucketSeconds = rawSeries.bucket_seconds;
    if (
      !Number.isSafeInteger(bucketSeconds) ||
      bucketSeconds <= 0 ||
      bucketSeconds > 86400
    ) {
      validationError(`${path}.bucket_seconds 必须为正整数秒`, "INVALID_SNAPSHOT");
    }
    if (seenBucketSeconds.has(bucketSeconds)) {
      validationError(`${path}.bucket_seconds 重复`, "INVALID_SNAPSHOT");
    }
    seenBucketSeconds.add(bucketSeconds);
    if (!Array.isArray(rawSeries.points)) {
      validationError(`${path}.points 必须为数组`, "INVALID_SNAPSHOT");
    }
    const points = rawSeries.points.map((point, pointIndex) =>
      validatePoint(point, seriesIndex, pointIndex),
    );
    return {
      requestedHours,
      effectiveHours,
      clampedHours: Math.min(effectiveHours, MAX_USAGE_HOURS),
      bucketSeconds,
      points,
    };
  });

  return {
    schemaVersion: ZENAVO_USAGE_SCHEMA_VERSION,
    capturedAt,
    capturedAtUnix,
    projectId,
    serviceId,
    serviceName,
    limits: { memoryMb, cpus, memoryBytes },
    series,
    totalPoints: series.reduce((total, item) => total + item.points.length, 0),
  };
}

function theoreticalBucketCount(effectiveHours, requestedHours, bucketSeconds) {
  const rawHours =
    Number.isFinite(effectiveHours) && effectiveHours > 0
      ? effectiveHours
      : requestedHours;
  if (!Number.isFinite(rawHours) || rawHours <= 0) return 0;
  const clampedHours = Math.min(rawHours, MAX_USAGE_HOURS);
  return Math.max(0, Math.floor((clampedHours * 3600) / bucketSeconds));
}

function computeBucketGap(seriesMeta, observedTimestamps) {
  const bucketSeconds = Number(seriesMeta?.bucketSeconds);
  const requestedHours =
    typeof seriesMeta?.requestedHours === "number" &&
    Number.isFinite(seriesMeta.requestedHours)
      ? seriesMeta.requestedHours
      : null;
  const effectiveHours =
    typeof seriesMeta?.effectiveHours === "number" &&
    Number.isFinite(seriesMeta.effectiveHours)
      ? seriesMeta.effectiveHours
      : null;
  const hasMeta = requestedHours !== null || effectiveHours !== null;
  let clampedHours = null;
  if (hasMeta) {
    const rawHours =
      effectiveHours !== null && effectiveHours > 0
        ? effectiveHours
        : requestedHours;
    clampedHours =
      rawHours !== null && Number.isFinite(rawHours) && rawHours > 0
        ? Math.min(rawHours, MAX_USAGE_HOURS)
        : null;
  }
  const theoreticalWindowBuckets = hasMeta
    ? theoreticalBucketCount(effectiveHours, requestedHours, bucketSeconds)
    : null;

  const sorted = Array.from(
    new Set(
      Array.from(observedTimestamps)
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value)),
    ),
  ).sort((a, b) => a - b);

  const observedCount = sorted.length;
  const spanStartTs = observedCount > 0 ? sorted[0] : null;
  const spanEndTs = observedCount > 0 ? sorted[observedCount - 1] : null;
  const missingTimestamps = [];
  let missingCount = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const gapSize = Math.ceil((curr - prev) / bucketSeconds) - 1;
    if (gapSize <= 0) continue;
    missingCount += gapSize;
    for (
      let step = 1;
      step <= gapSize && missingTimestamps.length < MAX_MISSING_TIMESTAMPS;
      step += 1
    ) {
      missingTimestamps.push(prev + step * bucketSeconds);
    }
  }
  return {
    bucketSeconds,
    requestedHours,
    effectiveHours,
    clampedHours,
    theoreticalWindowBuckets,
    expectedSpanBuckets: observedCount + missingCount,
    observedCount,
    missingCount,
    missingTimestamps,
    missingTimestampsTruncated: missingCount > MAX_MISSING_TIMESTAMPS,
    spanStartTs,
    spanEndTs,
    gapScope: "observed_span",
    uncoveredNotice: GAP_UNCOVERED_NOTICE,
  };
}

function statsFromEntries(entries) {
  let minTs = null;
  let maxTs = null;
  let sumCpuMillicores = 0;
  let sumMemoryBytes = 0;
  let minCpuMillicores = null;
  let maxCpuMillicores = null;
  let minMemoryBytes = null;
  let maxMemoryBytes = null;
  for (const entry of entries) {
    const ts = Number(entry.ts);
    const cpu = Number(entry.cpuMillicores);
    const memory = Number(entry.memoryBytes);
    if (minTs === null || ts < minTs) minTs = ts;
    if (maxTs === null || ts > maxTs) maxTs = ts;
    sumCpuMillicores += cpu;
    sumMemoryBytes += memory;
    if (minCpuMillicores === null || cpu < minCpuMillicores) minCpuMillicores = cpu;
    if (maxCpuMillicores === null || cpu > maxCpuMillicores) maxCpuMillicores = cpu;
    if (minMemoryBytes === null || memory < minMemoryBytes) minMemoryBytes = memory;
    if (maxMemoryBytes === null || memory > maxMemoryBytes) maxMemoryBytes = memory;
  }
  return {
    count: entries.length,
    minTs,
    maxTs,
    sumCpuMillicores,
    sumMemoryBytes,
    minCpuMillicores,
    maxCpuMillicores,
    minMemoryBytes,
    maxMemoryBytes,
  };
}

function summarizeSnapshotSeries(series) {
  const distinct = new Map();
  for (const point of series.points) {
    if (!distinct.has(point.ts)) distinct.set(point.ts, point);
  }
  const stats = statsFromEntries(
    Array.from(distinct.values()).map((point) => ({
      ts: point.ts,
      cpuMillicores: point.cpuMillicores,
      memoryBytes: point.memoryBytes,
    })),
  );
  return {
    distinct,
    stats,
    distinctPointCount: distinct.size,
    minBucketIso:
      stats.minTs === null ? null : new Date(stats.minTs * 1000).toISOString(),
    maxBucketIso:
      stats.maxTs === null ? null : new Date(stats.maxTs * 1000).toISOString(),
  };
}

function sanitizeErrorMessage(error) {
  const raw = error?.message ? String(error.message) : "导入失败";
  return raw.replace(/[\r\n]+/g, " ").slice(0, 300);
}

function normalizeImportOptions(options) {
  if (options === undefined || options === null) options = {};
  if (!isPlainObject(options)) {
    validationError("导入选项必须为对象", "INVALID_ARGUMENT");
  }
  if (options.dryRun !== undefined && typeof options.dryRun !== "boolean") {
    validationError("dryRun 必须为布尔值", "INVALID_ARGUMENT");
  }
  const dryRun = options.dryRun === true;
  const batchSize =
    options.batchSize === undefined
      ? DEFAULT_IMPORT_BATCH_SIZE
      : options.batchSize;
  if (
    !Number.isSafeInteger(batchSize) ||
    batchSize < MIN_IMPORT_BATCH_SIZE ||
    batchSize > MAX_IMPORT_BATCH_SIZE
  ) {
    validationError(
      `batchSize 必须为 ${MIN_IMPORT_BATCH_SIZE}-${MAX_IMPORT_BATCH_SIZE} 的整数`,
      "INVALID_ARGUMENT",
    );
  }
  let payloadSha256 = null;
  if (
    options.payloadSha256 !== undefined &&
    options.payloadSha256 !== null
  ) {
    if (
      typeof options.payloadSha256 !== "string" ||
      !/^[0-9a-fA-F]{64}$/.test(options.payloadSha256.trim())
    ) {
      validationError(
        "payloadSha256 必须为 64 位十六进制字符串",
        "INVALID_ARGUMENT",
      );
    }
    payloadSha256 = options.payloadSha256.trim().toLowerCase();
  }
  return { dryRun, batchSize, payloadSha256 };
}

function buildSampleRows(normalized) {
  const rows = [];
  normalized.series.forEach((series, seriesIndex) => {
    for (const point of series.points) {
      rows.push({
        seriesIndex,
        projectId: normalized.projectId,
        serviceId: normalized.serviceId,
        serviceName: normalized.serviceName,
        bucketSeconds: series.bucketSeconds,
        bucketTs: point.ts,
        bucketIso: new Date(point.ts * 1000).toISOString(),
        cpuMillicores: point.cpuMillicores,
        cpuCores: point.cpuMillicores / 1000,
        memoryBytes: point.memoryBytes,
        memoryMib: point.memoryBytes / (1024 * 1024),
        memoryMb: point.memoryBytes / 1e6,
        limitMemoryBytes: normalized.limits.memoryBytes,
        limitCpus: normalized.limits.cpus,
        requestedHours: series.requestedHours,
        effectiveHours: series.effectiveHours,
        rawPointJson: JSON.stringify([
          point.ts,
          point.cpuMillicores,
          point.memoryBytes,
        ]),
      });
    }
  });
  return rows;
}

const INSERT_SAMPLE_SQL = `
  INSERT OR IGNORE INTO zenavo_usage_samples (
    project_id, service_id, service_name, run_id, bucket_seconds, bucket_ts, bucket_iso,
    cpu_millicores, cpu_cores, memory_bytes, memory_mib, memory_mb,
    limit_memory_bytes, limit_cpus, requested_hours, effective_hours,
    raw_point_json, imported_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

function loadExistingTimestampSets(db, projectId, serviceId) {
  const sets = new Map();
  const rows = db
    .query(
      `SELECT bucket_seconds, bucket_ts FROM zenavo_usage_samples
       WHERE project_id = ? AND service_id = ?`,
    )
    .all(projectId, serviceId);
  for (const row of rows) {
    const bucketSeconds = Number(row.bucket_seconds);
    let set = sets.get(bucketSeconds);
    if (!set) {
      set = new Set();
      sets.set(bucketSeconds, set);
    }
    set.add(Number(row.bucket_ts));
  }
  return sets;
}

function buildPerGranularitySummaries(normalized, gapsByBucket) {
  return normalized.series.map((series, index) => {
    const summary = summarizeSnapshotSeries(series);
    const gap = gapsByBucket.get(series.bucketSeconds);
    return {
      bucketSeconds: series.bucketSeconds,
      requestedHours: series.requestedHours,
      effectiveHours: series.effectiveHours,
      clampedHours: series.clampedHours,
      theoreticalWindowBuckets: gap?.theoreticalWindowBuckets ?? null,
      expectedSpanBuckets: gap?.expectedSpanBuckets ?? 0,
      totalPoints: series.points.length,
      distinctPointCount: summary.distinctPointCount,
      insertedCount: 0,
      skippedDuplicateCount: 0,
      minTs: summary.stats.minTs,
      maxTs: summary.stats.maxTs,
      minBucketIso: summary.minBucketIso,
      maxBucketIso: summary.maxBucketIso,
      sumCpuMillicores: summary.stats.sumCpuMillicores,
      sumMemoryBytes: summary.stats.sumMemoryBytes,
      minCpuMillicores: summary.stats.minCpuMillicores,
      maxCpuMillicores: summary.stats.maxCpuMillicores,
      minMemoryBytes: summary.stats.minMemoryBytes,
      maxMemoryBytes: summary.stats.maxMemoryBytes,
      missingCount: gap?.missingCount ?? 0,
      index,
    };
  });
}

export function importZenavoUsageSnapshot(db, payload, options = {}) {
  if (!db || typeof db.query !== "function") {
    validationError("数据库连接无效", "INVALID_ARGUMENT");
  }
  const normalizedOptions = normalizeImportOptions(options);
  const { dryRun, batchSize } = normalizedOptions;
  const normalized = validateUsageSnapshot(payload);
  const payloadSha256 =
    normalizedOptions.payloadSha256 ??
    crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const rows = buildSampleRows(normalized);

  const gaps = [];
  const gapsByBucket = new Map();
  for (const series of normalized.series) {
    const summary = summarizeSnapshotSeries(series);
    const gap = computeBucketGap(
      {
        bucketSeconds: series.bucketSeconds,
        requestedHours: series.requestedHours,
        effectiveHours: series.effectiveHours,
      },
      summary.distinct.keys(),
    );
    gaps.push(gap);
    gapsByBucket.set(series.bucketSeconds, gap);
  }

  const perGranularity = buildPerGranularitySummaries(normalized, gapsByBucket);
  const seriesMetaJson = JSON.stringify(
    normalized.series.map((series) => {
      const summary = summarizeSnapshotSeries(series);
      return {
        bucketSeconds: series.bucketSeconds,
        requestedHours: series.requestedHours,
        effectiveHours: series.effectiveHours,
        clampedHours: series.clampedHours,
        pointCount: series.points.length,
        distinctPointCount: summary.distinctPointCount,
      };
    }),
  );
  const limitsJson = JSON.stringify(normalized.limits);
  const batchCount = Math.ceil(rows.length / batchSize) || 0;
  const startedAt = Date.now();

  if (dryRun) {
    const existingSets = loadExistingTimestampSets(
      db,
      normalized.projectId,
      normalized.serviceId,
    );
    let insertedCount = 0;
    let skippedDuplicateCount = 0;
    for (const row of rows) {
      let set = existingSets.get(row.bucketSeconds);
      if (!set) {
        set = new Set();
        existingSets.set(row.bucketSeconds, set);
      }
      const summary = perGranularity[row.seriesIndex];
      if (set.has(row.bucketTs)) {
        skippedDuplicateCount += 1;
        summary.skippedDuplicateCount += 1;
      } else {
        set.add(row.bucketTs);
        insertedCount += 1;
        summary.insertedCount += 1;
      }
    }
    const finishedAt = Date.now();
    return {
      dryRun: true,
      runId: null,
      status: "dry_run",
      payloadSha256,
      projectId: normalized.projectId,
      serviceId: normalized.serviceId,
      serviceName: normalized.serviceName,
      capturedAt: normalized.capturedAt,
      capturedAtUnix: normalized.capturedAtUnix,
      limits: normalized.limits,
      totalPoints: normalized.totalPoints,
      insertedCount,
      skippedDuplicateCount,
      batchSize,
      batchCount,
      perGranularity: perGranularity.map(stripInternalIndex),
      gaps,
      startedAt,
      finishedAt,
    };
  }

  const runInsert = db
    .query(
      `INSERT INTO zenavo_usage_import_runs (
         project_id, service_id, service_name, schema_version, captured_at,
         captured_at_unix, payload_sha256, status, batch_size, batch_count,
         total_points, inserted_count, skipped_duplicate_count, series_meta_json,
         limits_json, error_message, started_at, finished_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, 0, 0, ?, ?, NULL, ?, NULL, ?, ?)`,
    )
    .run(
      normalized.projectId,
      normalized.serviceId,
      normalized.serviceName,
      normalized.schemaVersion,
      normalized.capturedAt,
      normalized.capturedAtUnix,
      payloadSha256,
      batchSize,
      batchCount,
      normalized.totalPoints,
      seriesMetaJson,
      limitsJson,
      startedAt,
      startedAt,
      startedAt,
    );
  const runId = Number(runInsert.lastInsertRowid);

  const insertStmt = db.query(INSERT_SAMPLE_SQL);
  const importedAt = Date.now();
  const applyBatch = db.transaction((batch) => {
    const deltas = new Map();
    let batchInserted = 0;
    let batchSkipped = 0;
    for (const row of batch) {
      const result = insertStmt.run(
        row.projectId,
        row.serviceId,
        row.serviceName,
        runId,
        row.bucketSeconds,
        row.bucketTs,
        row.bucketIso,
        row.cpuMillicores,
        row.cpuCores,
        row.memoryBytes,
        row.memoryMib,
        row.memoryMb,
        row.limitMemoryBytes,
        row.limitCpus,
        row.requestedHours,
        row.effectiveHours,
        row.rawPointJson,
        importedAt,
      );
      const delta = deltas.get(row.seriesIndex) || { inserted: 0, skipped: 0 };
      if (Number(result.changes) > 0) {
        batchInserted += 1;
        delta.inserted += 1;
      } else {
        batchSkipped += 1;
        delta.skipped += 1;
      }
      deltas.set(row.seriesIndex, delta);
    }
    return { deltas, batchInserted, batchSkipped };
  });

  let insertedCount = 0;
  let skippedDuplicateCount = 0;
  try {
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const batch = rows.slice(offset, offset + batchSize);
      const outcome = applyBatch(batch);
      insertedCount += outcome.batchInserted;
      skippedDuplicateCount += outcome.batchSkipped;
      for (const [seriesIndex, delta] of outcome.deltas.entries()) {
        const summary = perGranularity[seriesIndex];
        if (!summary) continue;
        summary.insertedCount += delta.inserted;
        summary.skippedDuplicateCount += delta.skipped;
      }
    }
  } catch (error) {
    const failedAt = Date.now();
    try {
      db.query(
        `UPDATE zenavo_usage_import_runs
         SET status = 'failed', inserted_count = ?, skipped_duplicate_count = ?,
             error_message = ?, finished_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        insertedCount,
        skippedDuplicateCount,
        sanitizeErrorMessage(error),
        failedAt,
        failedAt,
        runId,
      );
    } catch {
      // Preserve the original batch error.
    }
    if (error && typeof error === "object") {
      try {
        error.runId = runId;
      } catch {
        // Ignore non-extensible error objects.
      }
    }
    throw error;
  }

  const finishedAt = Date.now();
  db.query(
    `UPDATE zenavo_usage_import_runs
     SET status = 'completed', inserted_count = ?, skipped_duplicate_count = ?,
         error_message = NULL, finished_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(insertedCount, skippedDuplicateCount, finishedAt, finishedAt, runId);

  return {
    dryRun: false,
    runId,
    status: "completed",
    payloadSha256,
    projectId: normalized.projectId,
    serviceId: normalized.serviceId,
    serviceName: normalized.serviceName,
    capturedAt: normalized.capturedAt,
    capturedAtUnix: normalized.capturedAtUnix,
    limits: normalized.limits,
    totalPoints: normalized.totalPoints,
    insertedCount,
    skippedDuplicateCount,
    batchSize,
    batchCount,
    perGranularity: perGranularity.map(stripInternalIndex),
    gaps,
    startedAt,
    finishedAt,
  };
}

function stripInternalIndex(entry) {
  const { index, ...rest } = entry;
  void index;
  return rest;
}

export function reconcileUsageSnapshot(db, payload) {
  if (!db || typeof db.query !== "function") {
    validationError("数据库连接无效", "INVALID_ARGUMENT");
  }
  const normalized = validateUsageSnapshot(payload);
  const snapshotBuckets = new Set(
    normalized.series.map((series) => series.bucketSeconds),
  );
  let unexplainedDiffCount = 0;
  let explainedDiffCount = 0;

  const perGranularity = normalized.series.map((series) => {
    const payloadMap = new Map();
    let duplicatePointsInSnapshot = 0;
    let duplicateValueMismatchCount = 0;
    for (const point of series.points) {
      if (payloadMap.has(point.ts)) {
        const existing = payloadMap.get(point.ts);
        if (
          existing.cpuMillicores === point.cpuMillicores &&
          existing.memoryBytes === point.memoryBytes
        ) {
          duplicatePointsInSnapshot += 1;
        } else {
          duplicateValueMismatchCount += 1;
        }
      } else {
        payloadMap.set(point.ts, point);
      }
    }
    const dbRows = db
      .query(
        `SELECT bucket_ts, cpu_millicores, memory_bytes
         FROM zenavo_usage_samples
         WHERE project_id = ? AND service_id = ? AND bucket_seconds = ?
         ORDER BY bucket_ts ASC`,
      )
      .all(
        normalized.projectId,
        normalized.serviceId,
        series.bucketSeconds,
      );
    const dbMap = new Map();
    for (const row of dbRows) {
      dbMap.set(Number(row.bucket_ts), {
        ts: Number(row.bucket_ts),
        cpuMillicores: Number(row.cpu_millicores),
        memoryBytes: Number(row.memory_bytes),
      });
    }

    let missingInDb = 0;
    let valueMismatchCount = duplicateValueMismatchCount;
    for (const [ts, point] of payloadMap.entries()) {
      const row = dbMap.get(ts);
      if (!row) {
        missingInDb += 1;
      } else if (
        row.cpuMillicores !== point.cpuMillicores ||
        row.memoryBytes !== point.memoryBytes
      ) {
        valueMismatchCount += 1;
      }
    }
    let extraInDb = 0;
    for (const ts of dbMap.keys()) {
      if (!payloadMap.has(ts)) extraInDb += 1;
    }

    const snapshotStats = statsFromEntries(
      Array.from(payloadMap.values()).map((point) => ({
        ts: point.ts,
        cpuMillicores: point.cpuMillicores,
        memoryBytes: point.memoryBytes,
      })),
    );
    const dbStats = statsFromEntries(Array.from(dbMap.values()));

    const metrics = {};
    let metricDiffCount = 0;
    for (const metric of RECONCILE_METRICS) {
      const snapshotValue = snapshotStats[metric];
      const dbValue = dbStats[metric];
      const ok = snapshotValue === dbValue;
      if (!ok) metricDiffCount += 1;
      let diff = null;
      if (
        typeof snapshotValue === "number" &&
        typeof dbValue === "number"
      ) {
        diff = dbValue - snapshotValue;
      }
      metrics[metric] = {
        snapshot: snapshotValue,
        db: dbValue,
        diff,
        ok,
      };
    }

    const granularityUnexplained =
      missingInDb + extraInDb + valueMismatchCount + metricDiffCount;
    unexplainedDiffCount += granularityUnexplained;
    explainedDiffCount += duplicatePointsInSnapshot;

    return {
      bucketSeconds: series.bucketSeconds,
      snapshotPointCount: series.points.length,
      snapshotDistinctCount: payloadMap.size,
      dbRowCount: dbMap.size,
      duplicatePointsInSnapshot,
      duplicateValueMismatchCount,
      missingInDb,
      extraInDb,
      valueMismatchCount,
      metricDiffCount,
      unexplainedDiffCount: granularityUnexplained,
      explainedDiffCount: duplicatePointsInSnapshot,
      metrics,
    };
  });

  const dbBucketRows = db
    .query(
      `SELECT bucket_seconds, COUNT(*) AS row_count
       FROM zenavo_usage_samples
       WHERE project_id = ? AND service_id = ?
       GROUP BY bucket_seconds
       ORDER BY bucket_seconds ASC`,
    )
    .all(normalized.projectId, normalized.serviceId);
  const unexpectedDbGranularities = [];
  for (const row of dbBucketRows) {
    const bucketSeconds = Number(row.bucket_seconds);
    if (!snapshotBuckets.has(bucketSeconds)) {
      const rowCount = Number(row.row_count);
      unexpectedDbGranularities.push({ bucketSeconds, rowCount });
      unexplainedDiffCount += rowCount;
    }
  }

  return {
    ok: unexplainedDiffCount === 0,
    unexplainedDiffCount,
    explainedDiffCount,
    perGranularity,
    unexpectedDbGranularities,
  };
}

function parsePositiveIntValue(raw, name, { max = null } = {}) {
  let value;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    value = Number(raw.trim());
  } else {
    queryParamError(`参数 ${name} 必须为正整数`);
  }
  if (!Number.isSafeInteger(value) || value <= 0) {
    queryParamError(`参数 ${name} 必须为正整数`);
  }
  if (max !== null && value > max) {
    queryParamError(`参数 ${name} 不能超过 ${max}`);
  }
  return value;
}

function parseTimeBoundary(raw, name) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
    }
    return raw;
  }
  if (typeof raw !== "string") {
    queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
  }
  if (/^\d+$/.test(trimmed)) {
    const value = Number(trimmed);
    if (!Number.isSafeInteger(value)) {
      queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
    }
    return value;
  }
  if (trimmed.length > 64) {
    queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
  }
  if (!isValidIsoCalendarString(trimmed)) {
    queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
  }
  const seconds = Math.floor(ms / 1000);
  if (!Number.isSafeInteger(seconds) || seconds < 0) {
    queryParamError(`参数 ${name} 必须为有效的 Unix 秒或 ISO8601 时间`);
  }
  return seconds;
}

export function parseUsageQueryParams(rawParams = {}) {
  if (!isPlainObject(rawParams)) {
    queryParamError("查询参数格式无效");
  }

  let serviceId = null;
  if (hasOwn(rawParams, "serviceId")) {
    const raw = rawParams.serviceId;
    if (raw === undefined || raw === null || typeof raw !== "string") {
      queryParamError("参数 serviceId 无效");
    }
    const trimmed = raw.trim();
    if (
      !trimmed ||
      trimmed.length > 200 ||
      /[\u0000-\u001f\u007f]/.test(trimmed)
    ) {
      queryParamError("参数 serviceId 无效");
    }
    serviceId = trimmed;
  }

  let bucketSeconds = null;
  if (hasOwn(rawParams, "bucketSeconds")) {
    const raw = rawParams.bucketSeconds;
    if (raw === undefined || raw === null || raw === "") {
      queryParamError("参数 bucketSeconds 仅支持 60/180/360");
    }
    const value = parsePositiveIntValue(raw, "bucketSeconds");
    if (!SUPPORTED_USAGE_BUCKET_SECONDS.includes(value)) {
      queryParamError("参数 bucketSeconds 仅支持 60/180/360");
    }
    bucketSeconds = value;
  }

  const fromSeconds = parseTimeBoundary(rawParams.from, "from");
  const toSeconds = parseTimeBoundary(rawParams.to, "to");
  if (fromSeconds !== null && toSeconds !== null && fromSeconds > toSeconds) {
    queryParamError("参数 from 不能晚于 to");
  }

  let page = 1;
  if (hasOwn(rawParams, "page")) {
    if (rawParams.page === undefined || rawParams.page === null) {
      queryParamError("参数 page 必须为正整数");
    }
    page = parsePositiveIntValue(rawParams.page, "page");
  }

  let pageSize = DEFAULT_QUERY_PAGE_SIZE;
  if (hasOwn(rawParams, "pageSize")) {
    if (rawParams.pageSize === undefined || rawParams.pageSize === null) {
      queryParamError(`参数 pageSize 必须为 1-${MAX_QUERY_PAGE_SIZE} 的整数`);
    }
    pageSize = parsePositiveIntValue(rawParams.pageSize, "pageSize", {
      max: MAX_QUERY_PAGE_SIZE,
    });
  }

  return { serviceId, bucketSeconds, fromSeconds, toSeconds, page, pageSize };
}

function buildEmptySummary() {
  return {
    hasData: false,
    sampleCount: 0,
    minTs: null,
    maxTs: null,
    minBucketIso: null,
    maxBucketIso: null,
    sumCpuMillicores: null,
    avgCpuMillicores: null,
    minCpuMillicores: null,
    maxCpuMillicores: null,
    avgCpuCores: null,
    maxCpuCores: null,
    sumMemoryBytes: null,
    avgMemoryBytes: null,
    minMemoryBytes: null,
    maxMemoryBytes: null,
    avgMemoryMib: null,
    maxMemoryMib: null,
    avgMemoryMb: null,
    maxMemoryMb: null,
    limitMemoryBytes: null,
    limitMemoryMib: null,
    limitCpus: null,
  };
}

function mapRunRow(row) {
  let series = [];
  let limits = null;
  try {
    const parsedSeries = JSON.parse(row.series_meta_json || "[]");
    if (Array.isArray(parsedSeries)) series = parsedSeries;
  } catch {
    series = [];
  }
  try {
    const parsedLimits = JSON.parse(row.limits_json || "null");
    if (isPlainObject(parsedLimits)) limits = parsedLimits;
  } catch {
    limits = null;
  }
  return {
    id: Number(row.id),
    projectId: row.project_id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    schemaVersion: Number(row.schema_version),
    capturedAt: row.captured_at,
    capturedAtUnix: Number(row.captured_at_unix),
    payloadSha256: row.payload_sha256,
    status: row.status,
    batchSize: Number(row.batch_size),
    batchCount: Number(row.batch_count),
    totalPoints: Number(row.total_points),
    insertedCount: Number(row.inserted_count),
    skippedDuplicateCount: Number(row.skipped_duplicate_count),
    series,
    limits,
    errorMessage: row.error_message || null,
    startedAt: Number(row.started_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapSampleRow(row) {
  return {
    projectId: row.project_id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    runId: Number(row.run_id),
    bucketSeconds: Number(row.bucket_seconds),
    bucketTs: Number(row.bucket_ts),
    bucketIso: row.bucket_iso,
    cpuMillicores: Number(row.cpu_millicores),
    cpuCores: Number(row.cpu_cores),
    memoryBytes: Number(row.memory_bytes),
    memoryMib: Number(row.memory_mib),
    memoryMb: Number(row.memory_mb),
    limitMemoryBytes: toNullableNumber(row.limit_memory_bytes),
    limitCpus: toNullableNumber(row.limit_cpus),
    requestedHours: Number(row.requested_hours),
    effectiveHours: Number(row.effective_hours),
    rawPointJson: row.raw_point_json,
    importedAt: Number(row.imported_at),
  };
}

function toNullableNumber(value) {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function queryZenavoUsage(db, rawParams = {}) {
  if (!db || typeof db.query !== "function") {
    validationError("数据库连接无效", "INVALID_ARGUMENT");
  }
  const params = parseUsageQueryParams(rawParams);

  const serviceRows = db
    .query(
      `SELECT project_id, service_id, MAX(service_name) AS service_name,
              COUNT(*) AS sample_count, MIN(bucket_ts) AS min_ts,
              MAX(bucket_ts) AS max_ts
       FROM zenavo_usage_samples
       GROUP BY project_id, service_id
       ORDER BY service_id ASC, project_id ASC`,
    )
    .all();
  const granularityRows = db
    .query(
      `SELECT DISTINCT project_id, service_id, bucket_seconds
       FROM zenavo_usage_samples
       ORDER BY bucket_seconds ASC`,
    )
    .all();
  const granularityMap = new Map();
  for (const row of granularityRows) {
    const key = `${row.project_id}\u0000${row.service_id}`;
    let list = granularityMap.get(key);
    if (!list) {
      list = [];
      granularityMap.set(key, list);
    }
    list.push(Number(row.bucket_seconds));
  }
  const services = serviceRows.map((row) => {
    const key = `${row.project_id}\u0000${row.service_id}`;
    const minTs = toNullableNumber(row.min_ts);
    const maxTs = toNullableNumber(row.max_ts);
    const granularities = granularityMap.get(key) || [];
    return {
      projectId: row.project_id,
      serviceId: row.service_id,
      serviceName: row.service_name || "",
      granularities: Array.from(new Set(granularities)),
      sampleCount: Number(row.sample_count || 0),
      minTs,
      maxTs,
      minBucketIso:
        minTs === null ? null : new Date(minTs * 1000).toISOString(),
      maxBucketIso:
        maxTs === null ? null : new Date(maxTs * 1000).toISOString(),
    };
  });

  let selectedService = null;
  if (params.serviceId) {
    selectedService =
      services.find((service) => service.serviceId === params.serviceId) ||
      null;
  } else if (services.length > 0) {
    selectedService = services[0];
  }

  const granularities = selectedService ? selectedService.granularities : [];
  let selectedBucketSeconds = params.bucketSeconds;
  if (selectedBucketSeconds === null) {
    selectedBucketSeconds = [60, 180, 360].find((value) =>
      granularities.includes(value),
    );
    if (selectedBucketSeconds === undefined) {
      selectedBucketSeconds = granularities[0] ?? null;
    }
  }

  let runs = [];
  if (selectedService) {
    runs = db
      .query(
        `SELECT * FROM zenavo_usage_import_runs
         WHERE project_id = ? AND service_id = ?
         ORDER BY id DESC
         LIMIT 100`,
      )
      .all(selectedService.projectId, selectedService.serviceId)
      .map(mapRunRow);
  }

  let summary = buildEmptySummary();
  let samples = [];
  let chartPoints = [];
  let chartTruncated = false;
  let total = 0;
  let gaps = [];

  if (selectedService && selectedBucketSeconds !== null) {
    const projectId = selectedService.projectId;
    const serviceId = selectedService.serviceId;
    const bucketSeconds = selectedBucketSeconds;
    const where = [
      "project_id = ?",
      "service_id = ?",
      "bucket_seconds = ?",
    ];
    const args = [projectId, serviceId, bucketSeconds];
    if (params.fromSeconds !== null) {
      where.push("bucket_ts >= ?");
      args.push(params.fromSeconds);
    }
    if (params.toSeconds !== null) {
      where.push("bucket_ts <= ?");
      args.push(params.toSeconds);
    }
    const whereSql = where.join(" AND ");

    const aggregate = db
      .query(
        `SELECT COUNT(*) AS sample_count, MIN(bucket_ts) AS min_ts,
                MAX(bucket_ts) AS max_ts,
                SUM(cpu_millicores) AS sum_cpu, AVG(cpu_millicores) AS avg_cpu,
                MIN(cpu_millicores) AS min_cpu, MAX(cpu_millicores) AS max_cpu,
                SUM(memory_bytes) AS sum_mem, AVG(memory_bytes) AS avg_mem,
                MIN(memory_bytes) AS min_mem, MAX(memory_bytes) AS max_mem
         FROM zenavo_usage_samples
         WHERE ${whereSql}`,
      )
      .get(...args);
    total = Number(aggregate?.sample_count || 0);

    const limitRow =
      total > 0
        ? db
            .query(
              `SELECT limit_memory_bytes, limit_cpus
               FROM zenavo_usage_samples
               WHERE ${whereSql}
               ORDER BY bucket_ts DESC LIMIT 1`,
            )
            .get(...args)
        : null;
    const latestRunWithLimits = runs.find((run) => run.limits);
    const limitMemoryBytes =
      limitRow !== null
        ? toNullableNumber(limitRow.limit_memory_bytes)
        : toNullableNumber(latestRunWithLimits?.limits?.memoryBytes);
    const limitCpus =
      limitRow !== null
        ? toNullableNumber(limitRow.limit_cpus)
        : toNullableNumber(latestRunWithLimits?.limits?.cpus);

    if (total > 0) {
      const minTs = toNullableNumber(aggregate.min_ts);
      const maxTs = toNullableNumber(aggregate.max_ts);
      const sumCpu = toNullableNumber(aggregate.sum_cpu);
      const avgCpu = toNullableNumber(aggregate.avg_cpu);
      const minCpu = toNullableNumber(aggregate.min_cpu);
      const maxCpu = toNullableNumber(aggregate.max_cpu);
      const sumMem = toNullableNumber(aggregate.sum_mem);
      const avgMem = toNullableNumber(aggregate.avg_mem);
      const minMem = toNullableNumber(aggregate.min_mem);
      const maxMem = toNullableNumber(aggregate.max_mem);
      summary = {
        hasData: true,
        sampleCount: total,
        minTs,
        maxTs,
        minBucketIso:
          minTs === null ? null : new Date(minTs * 1000).toISOString(),
        maxBucketIso:
          maxTs === null ? null : new Date(maxTs * 1000).toISOString(),
        sumCpuMillicores: sumCpu,
        avgCpuMillicores: avgCpu,
        minCpuMillicores: minCpu,
        maxCpuMillicores: maxCpu,
        avgCpuCores: avgCpu === null ? null : avgCpu / 1000,
        maxCpuCores: maxCpu === null ? null : maxCpu / 1000,
        sumMemoryBytes: sumMem,
        avgMemoryBytes: avgMem,
        minMemoryBytes: minMem,
        maxMemoryBytes: maxMem,
        avgMemoryMib: avgMem === null ? null : avgMem / (1024 * 1024),
        maxMemoryMib: maxMem === null ? null : maxMem / (1024 * 1024),
        avgMemoryMb: avgMem === null ? null : avgMem / 1e6,
        maxMemoryMb: maxMem === null ? null : maxMem / 1e6,
        limitMemoryBytes,
        limitMemoryMib:
          limitMemoryBytes === null ? null : limitMemoryBytes / (1024 * 1024),
        limitCpus,
      };
    } else {
      summary = {
        ...buildEmptySummary(),
        limitMemoryBytes,
        limitMemoryMib:
          limitMemoryBytes === null
            ? null
            : limitMemoryBytes / (1024 * 1024),
        limitCpus,
      };
    }

    const offset = (params.page - 1) * params.pageSize;
    samples = db
      .query(
        `SELECT * FROM zenavo_usage_samples
         WHERE ${whereSql}
         ORDER BY bucket_ts DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.pageSize, offset)
      .map(mapSampleRow);

    const chartRows = db
      .query(
        `SELECT bucket_ts, bucket_iso, cpu_millicores, cpu_cores,
                memory_bytes, memory_mib, memory_mb
         FROM zenavo_usage_samples
         WHERE ${whereSql}
         ORDER BY bucket_ts DESC
         LIMIT ?`,
      )
      .all(...args, MAX_CHART_POINTS);
    chartTruncated = total > chartRows.length;
    chartPoints = chartRows
      .slice()
      .reverse()
      .map((row) => ({
        ts: Number(row.bucket_ts),
        bucketIso: row.bucket_iso,
        cpuMillicores: Number(row.cpu_millicores),
        cpuCores: Number(row.cpu_cores),
        memoryBytes: Number(row.memory_bytes),
        memoryMib: Number(row.memory_mib),
        memoryMb: Number(row.memory_mb),
      }));

    if (total > 0) {
      const metaRun = runs.find(
        (run) =>
          Array.isArray(run.series) &&
          run.series.some(
            (item) => Number(item.bucketSeconds) === selectedBucketSeconds,
          ),
      );
      const meta = metaRun
        ? metaRun.series.find(
            (item) => Number(item.bucketSeconds) === selectedBucketSeconds,
          )
        : null;
      const observedRows = db
        .query(
          `SELECT bucket_ts FROM zenavo_usage_samples
           WHERE ${whereSql}
           ORDER BY bucket_ts ASC`,
        )
        .all(...args);
      const observed = observedRows.map((row) => Number(row.bucket_ts));
      const gap = computeBucketGap(
        {
          bucketSeconds: selectedBucketSeconds,
          requestedHours: meta ? toNullableNumber(meta.requestedHours) : null,
          effectiveHours: meta ? toNullableNumber(meta.effectiveHours) : null,
        },
        observed,
      );
      gaps = [
        {
          ...gap,
          runId: metaRun ? metaRun.id : null,
          capturedAt: metaRun ? metaRun.capturedAt : null,
        },
      ];
    }
  }

  const totalPages = total > 0 ? Math.ceil(total / params.pageSize) : 0;

  return {
    services,
    granularities,
    selected:
      selectedService && selectedBucketSeconds !== null
        ? {
            projectId: selectedService.projectId,
            serviceId: selectedService.serviceId,
            serviceName: selectedService.serviceName,
            bucketSeconds: selectedBucketSeconds,
          }
        : null,
    query: {
      serviceId: selectedService?.serviceId ?? null,
      projectId: selectedService?.projectId ?? null,
      bucketSeconds: selectedBucketSeconds,
      fromSeconds: params.fromSeconds,
      toSeconds: params.toSeconds,
      page: params.page,
      pageSize: params.pageSize,
    },
    summary,
    gaps,
    batches: runs,
    runs,
    samples,
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      total,
      totalPages,
      hasPrev: params.page > 1,
      hasNext: totalPages > 0 && params.page < totalPages,
    },
    chartPoints,
    chartTruncated,
  };
}
