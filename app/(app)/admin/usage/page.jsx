"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/useAuthStore";
import { isAdminRole } from "@/lib/roles";
import {
  MaterialSymbolsArrowBackRounded,
  MaterialSymbolsRefreshRounded,
} from "@/components/icons";

const fieldClassName =
  "min-h-11 w-full rounded-lg border border-line bg-background-light px-3 py-2 text-sm text-ink placeholder:text-muted focus:bg-surface-light focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-surface-light";

const EMPTY_SUMMARY = {
  hasData: false,
  sampleCount: 0,
  minTs: null,
  maxTs: null,
  minBucketIso: null,
  maxBucketIso: null,
  avgCpuMillicores: null,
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

function formatNumber(value, digits = 2) {
  if (value === null || value === undefined) return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return num.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  });
}

function formatBucketTime(unixSeconds) {
  if (unixSeconds === null || unixSeconds === undefined) return "—";
  const num = Number(unixSeconds);
  if (!Number.isFinite(num)) return "—";
  return `${new Date(num * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

function formatUnixMs(ms) {
  if (ms === null || ms === undefined) return "—";
  const num = Number(ms);
  if (!Number.isFinite(num)) return "—";
  return `${new Date(num).toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

function formatAxisTime(ts) {
  if (ts === null || ts === undefined) return "";
  return new Date(Number(ts) * 1000).toISOString().slice(5, 16).replace("T", " ");
}

function statusStyle(status) {
  if (status === "completed") return "bg-emerald-500/15 text-emerald-700";
  if (status === "failed") return "bg-red-500/15 text-danger";
  return "bg-amber-500/15 text-amber-700";
}

function statusLabel(status) {
  if (status === "completed") return "已完成";
  if (status === "failed") return "失败";
  if (status === "running") return "进行中";
  return status || "未知";
}

function UsageChart({
  title,
  description,
  points,
  bucketSeconds,
  valueKey,
  strokeColor,
  limitValue,
  limitLabel,
  valueLabel,
}) {
  const width = 720;
  const height = 200;
  const padLeft = 56;
  const padRight = 16;
  const padTop = 26;
  const padBottom = 28;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;

  const sorted = (Array.isArray(points) ? points : [])
    .filter((point) => Number.isFinite(Number(point?.[valueKey])))
    .slice()
    .sort((a, b) => a.ts - b.ts);

  if (sorted.length === 0) {
    return (
      <div className="rounded-xl bg-surface-light p-4 sm:p-5">
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
        <div className="mt-4 flex h-40 items-center justify-center rounded-lg border border-dashed border-line text-xs text-muted">
          暂无样本数据
        </div>
      </div>
    );
  }

  const minTs = sorted[0].ts;
  const maxTs = sorted[sorted.length - 1].ts;
  const span = maxTs - minTs;
  const maxObserved = sorted.reduce(
    (max, point) => Math.max(max, Number(point[valueKey])),
    0,
  );
  const domainMaxRaw = Math.max(
    maxObserved,
    Number.isFinite(Number(limitValue)) ? Number(limitValue) : 0,
  );
  const domainMax = domainMaxRaw > 0 ? domainMaxRaw * 1.1 : 1;
  const xFor = (ts) =>
    span > 0
      ? padLeft + ((ts - minTs) / span) * plotWidth
      : padLeft + plotWidth / 2;
  const yFor = (value) =>
    padTop + plotHeight - (Math.max(0, Number(value)) / domainMax) * plotHeight;

  const segments = [];
  let currentSegment = [];
  let previousTs = null;
  for (const point of sorted) {
    if (
      previousTs !== null &&
      point.ts - previousTs > Number(bucketSeconds || 1)
    ) {
      if (currentSegment.length > 0) segments.push(currentSegment);
      currentSegment = [];
    }
    currentSegment.push(point);
    previousTs = point.ts;
  }
  if (currentSegment.length > 0) segments.push(currentSegment);

  const gridFractions = [0, 0.25, 0.5, 0.75, 1];
  const hasLimit =
    limitValue !== null &&
    limitValue !== undefined &&
    Number.isFinite(Number(limitValue)) &&
    Number(limitValue) >= 0;
  const limitY = hasLimit ? yFor(Number(limitValue)) : null;

  return (
    <div className="rounded-xl bg-surface-light p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="mt-0.5 text-xs text-muted">{description}</p>
        </div>
        <span className="text-xs text-muted">
          峰值 {valueLabel(maxObserved)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-3 h-auto w-full"
        role="img"
        aria-label={`${title}曲线`}
      >
        <rect
          x={padLeft}
          y={padTop}
          width={plotWidth}
          height={plotHeight}
          fill="#fffefa"
          stroke="#e5e3dc"
        />
        {gridFractions.map((fraction) => {
          const y = padTop + plotHeight * fraction;
          const value = domainMax * (1 - fraction);
          return (
            <g key={fraction}>
              <line
                x1={padLeft}
                y1={y}
                x2={padLeft + plotWidth}
                y2={y}
                stroke="#e5e3dc"
                strokeWidth="1"
                strokeDasharray={fraction === 0 ? undefined : "3 4"}
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="10"
                fill="#686b70"
              >
                {formatNumber(value, 1)}
              </text>
            </g>
          );
        })}
        {hasLimit && (
          <g>
            <line
              x1={padLeft}
              y1={limitY}
              x2={padLeft + plotWidth}
              y2={limitY}
              stroke="#ef4444"
              strokeWidth="1.5"
              strokeDasharray="6 4"
            />
            <text
              x={padLeft + plotWidth - 4}
              y={Math.max(padTop + 12, limitY - 4)}
              textAnchor="end"
              fontSize="10"
              fill="#ef4444"
            >
              {limitLabel}
            </text>
          </g>
        )}
        {segments.map((segment, index) => {
          if (segment.length === 1) {
            const point = segment[0];
            return (
              <circle
                key={`dot-${index}`}
                cx={xFor(point.ts)}
                cy={yFor(point[valueKey])}
                r="3"
                fill={strokeColor}
              />
            );
          }
          const polylinePoints = segment
            .map(
              (point) =>
                `${xFor(point.ts).toFixed(2)},${yFor(point[valueKey]).toFixed(2)}`,
            )
            .join(" ");
          return (
            <polyline
              key={`seg-${index}`}
              points={polylinePoints}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}
        <text
          x={padLeft}
          y={height - 8}
          fontSize="10"
          fill="#686b70"
        >
          {formatAxisTime(minTs)}
        </text>
        <text
          x={padLeft + plotWidth}
          y={height - 8}
          textAnchor="end"
          fontSize="10"
          fill="#686b70"
        >
          {formatAxisTime(maxTs)}
        </text>
      </svg>
      <p className="mt-1 text-[11px] text-muted">
        缺桶处断线显示，不插值、不补零。
      </p>
    </div>
  );
}

export default function AdminUsagePage() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const hydrated = useAuthStore((state) => state.hydrated);

  const [services, setServices] = useState([]);
  const [granularities, setGranularities] = useState([]);
  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [bucketSeconds, setBucketSeconds] = useState("");
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [appliedFrom, setAppliedFrom] = useState("");
  const [appliedTo, setAppliedTo] = useState("");
  const [page, setPage] = useState(1);
  const [refreshTick, setRefreshTick] = useState(0);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);
  const pageSize = 50;

  useEffect(() => {
    if (hydrated && user && !isAdminRole(user.role)) {
      router.replace("/");
    }
  }, [hydrated, user, router]);

  const loadUsageData = async () => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setLoading(true);
    setError("");
    try {
      const search = new URLSearchParams();
      if (selectedServiceId) search.set("serviceId", selectedServiceId);
      if (bucketSeconds) search.set("bucketSeconds", bucketSeconds);
      if (appliedFrom.trim()) search.set("from", appliedFrom.trim());
      if (appliedTo.trim()) search.set("to", appliedTo.trim());
      search.set("page", String(page));
      search.set("pageSize", String(pageSize));
      const res = await fetch(`/api/admin/usage?${search.toString()}`, {
        cache: "no-store",
      });
      if (res.status === 403) {
        router.replace("/");
        return;
      }
      if (res.status === 401) {
        router.replace("/login?error=expired");
        return;
      }
      const payload = await res.json().catch(() => null);
      if (seq !== requestSeq.current) return;
      if (!res.ok) {
        setError(payload?.error || "加载用量数据失败");
        return;
      }
      setData(payload);
      setServices(Array.isArray(payload?.services) ? payload.services : []);
      setGranularities(
        Array.isArray(payload?.granularities) ? payload.granularities : [],
      );
      if (!selectedServiceId && payload?.selected?.serviceId) {
        setSelectedServiceId(payload.selected.serviceId);
      }
      if (!bucketSeconds && payload?.selected?.bucketSeconds) {
        setBucketSeconds(String(payload.selected.bucketSeconds));
      }
    } catch {
      if (seq === requestSeq.current) {
        setError("网络错误，加载用量数据失败");
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!hydrated || !isAdminRole(user?.role)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadUsageData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hydrated,
    user?.role,
    selectedServiceId,
    bucketSeconds,
    appliedFrom,
    appliedTo,
    page,
    refreshTick,
  ]);

  const handleServiceChange = (event) => {
    setSelectedServiceId(event.target.value);
    setBucketSeconds("");
    setPage(1);
  };

  const handleBucketChange = (event) => {
    setBucketSeconds(event.target.value);
    setPage(1);
  };

  const handleApplyFilters = (event) => {
    event.preventDefault();
    setAppliedFrom(fromInput.trim());
    setAppliedTo(toInput.trim());
    setPage(1);
    setRefreshTick((value) => value + 1);
  };

  const handleResetFilters = () => {
    setFromInput("");
    setToInput("");
    setAppliedFrom("");
    setAppliedTo("");
    setPage(1);
    setRefreshTick((value) => value + 1);
  };

  if (!hydrated || (user && !isAdminRole(user.role))) {
    return (
      <div className="mx-auto w-full max-w-6xl py-12 text-center text-sm text-muted">
        正在验证管理员权限…
      </div>
    );
  }

  const summary = data?.summary || EMPTY_SUMMARY;
  const gaps = Array.isArray(data?.gaps) ? data.gaps : [];
  const batches = Array.isArray(data?.batches) ? data.batches : [];
  const samples = Array.isArray(data?.samples) ? data.samples : [];
  const chartPoints = Array.isArray(data?.chartPoints) ? data.chartPoints : [];
  const pagination = data?.pagination || {
    page,
    pageSize,
    total: 0,
    totalPages: 0,
    hasPrev: false,
    hasNext: false,
  };
  const selectedService = services.find(
    (service) =>
      service.serviceId === (selectedServiceId || data?.selected?.serviceId),
  );
  const totalMissing = gaps.reduce(
    (total, gap) => total + Number(gap.missingCount || 0),
    0,
  );
  const currentBucketSeconds =
    bucketSeconds || (data?.selected?.bucketSeconds ?? "");
  const limitMemoryMib =
    summary.limitMemoryMib !== null &&
    summary.limitMemoryMib !== undefined
      ? Number(summary.limitMemoryMib)
      : null;
  const memoryLimitPct =
    summary.hasData &&
    limitMemoryMib &&
    limitMemoryMib > 0 &&
    Number.isFinite(Number(summary.maxMemoryMib))
      ? (Number(summary.maxMemoryMib) / limitMemoryMib) * 100
      : null;

  return (
    <div className="mx-auto w-full max-w-6xl py-4 text-ink sm:py-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Link
            href="/admin"
            className="ui-button ui-icon-button"
            aria-label="返回管理首页"
            title="返回管理首页"
          >
            <MaterialSymbolsArrowBackRounded className="text-lg" />
          </Link>
          <div>
            <h1 className="font-display text-2xl font-semibold">
              Zenavo 用量监控
            </h1>
            <p className="mt-1 text-xs text-muted">
              只读查看已导入的 Zenavo 用量快照、缺桶情况与导入批次审计记录。
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/admin" className="ui-button hidden sm:inline-flex">
            返回管理首页
          </Link>
          <button
            type="button"
            onClick={() => setRefreshTick((value) => value + 1)}
            disabled={loading}
            className="ui-button"
          >
            <MaterialSymbolsRefreshRounded className="text-lg" />
            {loading ? "加载中…" : "刷新"}
          </button>
        </div>
      </header>

      <form
        onSubmit={handleApplyFilters}
        className="mb-5 rounded-xl bg-surface-light p-4 sm:p-5"
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <div>
            <label
              htmlFor="usage-service"
              className="mb-1 block text-xs font-medium text-muted"
            >
              服务
            </label>
            <select
              id="usage-service"
              className={fieldClassName}
              value={selectedServiceId}
              onChange={handleServiceChange}
              disabled={services.length === 0}
            >
              {services.length === 0 && (
                <option value="">暂无可用服务</option>
              )}
              {services.map((service) => (
                <option
                  key={`${service.projectId}:${service.serviceId}`}
                  value={service.serviceId}
                >
                  {service.serviceName
                    ? `${service.serviceName} (${service.serviceId})`
                    : service.serviceId}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="usage-granularity"
              className="mb-1 block text-xs font-medium text-muted"
            >
              粒度
            </label>
            <select
              id="usage-granularity"
              className={fieldClassName}
              value={currentBucketSeconds}
              onChange={handleBucketChange}
              disabled={services.length === 0}
            >
              {[60, 180, 360].map((value) => (
                <option
                  key={value}
                  value={String(value)}
                  disabled={
                    granularities.length > 0 &&
                    !granularities.includes(value) &&
                    String(value) !== String(currentBucketSeconds)
                  }
                >
                  {value} 秒
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="usage-from"
              className="mb-1 block text-xs font-medium text-muted"
            >
              起始时间（Unix 秒或 ISO8601）
            </label>
            <input
              id="usage-from"
              type="text"
              className={fieldClassName}
              placeholder="例如 2026-12-19T00:00:00Z"
              value={fromInput}
              onChange={(event) => setFromInput(event.target.value)}
            />
          </div>
          <div>
            <label
              htmlFor="usage-to"
              className="mb-1 block text-xs font-medium text-muted"
            >
              结束时间（Unix 秒或 ISO8601）
            </label>
            <input
              id="usage-to"
              type="text"
              className={fieldClassName}
              placeholder="例如 1766102400"
              value={toInput}
              onChange={(event) => setToInput(event.target.value)}
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="submit" className="ui-button ui-button-primary">
            应用时间过滤
          </button>
          <button
            type="button"
            onClick={handleResetFilters}
            className="ui-button"
          >
            重置
          </button>
          {data?.selected && (
            <span className="text-xs text-muted">
              当前：{data.selected.serviceName || data.selected.serviceId} ·{" "}
              {data.selected.bucketSeconds} 秒粒度
              {selectedService
                ? ` · ${selectedService.projectId}`
                : ""}
            </span>
          )}
        </div>
      </form>

      {error && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setRefreshTick((value) => value + 1)}
            className="ui-button"
          >
            重试
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-xl bg-surface-light p-8 text-center text-sm text-muted">
          正在加载用量数据…
        </div>
      ) : services.length === 0 ? (
        <div className="rounded-xl bg-surface-light p-8 text-center">
          <h2 className="text-base font-semibold">暂无需展示的用量数据</h2>
          <p className="mt-1 text-xs text-muted">
            请先在服务端执行一次性 Zenavo 用量快照导入脚本，导入完成后刷新此页面。
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl bg-surface-light p-4">
              <div className="text-xs text-muted">样本总数</div>
              <div className="mt-1 text-2xl font-semibold">
                {formatNumber(summary.sampleCount, 0)}
              </div>
              <div className="mt-1 text-[11px] text-muted">
                {summary.hasData
                  ? `${formatBucketTime(summary.minTs)} 至 ${formatBucketTime(summary.maxTs)}`
                  : "当前筛选条件下无样本"}
              </div>
            </div>
            <div className="rounded-xl bg-surface-light p-4">
              <div className="text-xs text-muted">CPU 均值 / 峰值</div>
              <div className="mt-1 text-2xl font-semibold">
                {formatNumber(summary.avgCpuCores, 3)}{" "}
                <span className="text-sm font-normal text-muted">cores</span>
              </div>
              <div className="mt-1 text-[11px] text-muted">
                峰值 {formatNumber(summary.maxCpuCores, 3)} cores（
                {formatNumber(summary.maxCpuMillicores, 0)} m）
              </div>
            </div>
            <div className="rounded-xl bg-surface-light p-4">
              <div className="text-xs text-muted">内存峰值 / 限额</div>
              <div className="mt-1 text-2xl font-semibold">
                {formatNumber(summary.maxMemoryMib, 2)}{" "}
                <span className="text-sm font-normal text-muted">MiB</span>
              </div>
              <div className="mt-1 text-[11px] text-muted">
                限额{" "}
                {limitMemoryMib === null
                  ? "未设置"
                  : `${formatNumber(limitMemoryMib, 0)} MiB`}
                {memoryLimitPct !== null
                  ? ` · 占限额 ${formatNumber(memoryLimitPct, 1)}%`
                  : ""}
                {" · "}CPU 限额{" "}
                {summary.limitCpus === null ||
                summary.limitCpus === undefined
                  ? "未设置"
                  : formatNumber(summary.limitCpus, 2)}
              </div>
            </div>
            <div className="rounded-xl bg-surface-light p-4">
              <div className="text-xs text-muted">缺失桶 / 导入批次</div>
              <div className="mt-1 text-2xl font-semibold">
                {formatNumber(totalMissing, 0)}{" "}
                <span className="text-sm font-normal text-muted">桶缺失</span>
              </div>
              <div className="mt-1 text-[11px] text-muted">
                共 {formatNumber(batches.length, 0)} 个导入批次
              </div>
            </div>
          </section>

          {gaps.length > 0 && (
            <section className="rounded-xl bg-surface-light p-4 sm:p-5">
              <h2 className="text-base font-semibold">缺口检测</h2>
              <p className="mt-0.5 text-xs text-muted">
                只统计首末实际样本之间相邻样本的缺口；首尾未返回样本的原因无法从 Usage
                接口判定；不补零、不插值。窗口理论上限仅按
                effectiveHours/requestedHours（超过 24 小时钳制为 24）与粒度推算，仅供参考，不参与缺口计算。
              </p>
              <div className="mt-3 space-y-2">
                {gaps.map((gap) => (
                  <div
                    key={`${gap.bucketSeconds}-${gap.runId ?? "gap"}`}
                    className="rounded-lg border border-line bg-background-light p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="font-semibold">
                        {gap.bucketSeconds} 秒粒度
                      </span>
                      <span className="text-muted">
                        实际覆盖 {formatBucketTime(gap.spanStartTs)} 至{" "}
                        {formatBucketTime(gap.spanEndTs)}
                      </span>
                      <span className="text-muted">
                        区间内应有 {formatNumber(gap.expectedSpanBuckets, 0)} 桶 ·
                        实际 {formatNumber(gap.observedCount, 0)} 桶
                      </span>
                      <span
                        className={
                          gap.missingCount > 0
                            ? "font-medium text-danger"
                            : "text-emerald-700"
                        }
                      >
                        缺失 {formatNumber(gap.missingCount, 0)} 桶
                      </span>
                      <span className="text-muted">
                        窗口理论上限（仅供参考）{" "}
                        {formatNumber(gap.theoreticalWindowBuckets, 0)} 桶
                      </span>
                      {gap.missingTimestampsTruncated && (
                        <span className="text-muted">
                          （仅展示前 {gap.missingTimestamps.length} 条）
                        </span>
                      )}
                    </div>
                    {gap.uncoveredNotice && (
                      <p className="mt-1 text-[11px] text-muted">
                        {gap.uncoveredNotice}
                      </p>
                    )}
                    {gap.missingCount > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {gap.missingTimestamps.slice(0, 12).map((ts) => (
                          <span
                            key={ts}
                            className="rounded bg-surface-active px-1.5 py-0.5 font-mono text-[11px] text-muted"
                          >
                            {formatBucketTime(ts)}
                          </span>
                        ))}
                        {gap.missingTimestamps.length > 12 && (
                          <span className="px-1 text-[11px] text-muted">
                            +{gap.missingTimestamps.length - 12} 条…
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="grid gap-4 lg:grid-cols-2">
            <UsageChart
              title="CPU 用量曲线"
              description="单位：m（毫核），1 core = 1000 m"
              points={chartPoints}
              bucketSeconds={currentBucketSeconds}
              valueKey="cpuMillicores"
              strokeColor="#876019"
              valueLabel={(value) => `${formatNumber(value, 0)} m`}
            />
            <UsageChart
              title="内存用量曲线"
              description="单位：MiB；红色虚线为内存限额"
              points={chartPoints}
              bucketSeconds={currentBucketSeconds}
              valueKey="memoryMib"
              strokeColor="#2563eb"
              limitValue={limitMemoryMib}
              limitLabel={
                limitMemoryMib !== null
                  ? `限额 ${formatNumber(limitMemoryMib, 0)} MiB`
                  : ""
              }
              valueLabel={(value) => `${formatNumber(value, 2)} MiB`}
            />
          </section>

          <section className="rounded-xl bg-surface-light p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">导入批次审计</h2>
                <p className="mt-0.5 text-xs text-muted">
                  记录每次导入的状态、快照摘要与新增/跳过数量。
                </p>
              </div>
            </div>
            {batches.length === 0 ? (
              <p className="mt-3 text-xs text-muted">暂无导入批次记录。</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-muted">
                      <th className="py-2.5 pr-4 font-medium">批次</th>
                      <th className="py-2.5 pr-4 font-medium">状态</th>
                      <th className="py-2.5 pr-4 font-medium">服务</th>
                      <th className="py-2.5 pr-4 font-medium">粒度</th>
                      <th className="py-2.5 pr-4 font-medium">点数</th>
                      <th className="py-2.5 pr-4 font-medium">快照 SHA-256</th>
                      <th className="py-2.5 pr-4 font-medium">开始 / 完成</th>
                      <th className="py-2.5 font-medium">错误</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {batches.map((batch) => (
                      <tr key={batch.id}>
                        <td className="py-3 pr-4 font-mono text-xs">
                          #{batch.id}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusStyle(batch.status)}`}
                          >
                            {statusLabel(batch.status)}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-xs">
                          {batch.serviceName || batch.serviceId}
                        </td>
                        <td className="py-3 pr-4 text-xs text-muted">
                          {Array.isArray(batch.series) &&
                          batch.series.length > 0
                            ? batch.series
                                .map((item) => `${item.bucketSeconds}s`)
                                .join(" / ")
                            : "—"}
                        </td>
                        <td className="py-3 pr-4 text-xs">
                          总 {batch.totalPoints} · 新增 {batch.insertedCount} ·
                          跳过 {batch.skippedDuplicateCount}
                        </td>
                        <td className="py-3 pr-4 font-mono text-[11px] text-muted">
                          <span title={batch.payloadSha256}>
                            {String(batch.payloadSha256 || "").slice(0, 12)}…
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-[11px] text-muted">
                          <div>{formatUnixMs(batch.startedAt)}</div>
                          <div>{formatUnixMs(batch.finishedAt)}</div>
                        </td>
                        <td className="py-3 text-[11px] text-danger">
                          {batch.errorMessage || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-xl bg-surface-light p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">用量明细</h2>
                <p className="mt-0.5 text-xs text-muted">
                  同时保留原始单位与标准化换算结果，按时间倒序分页展示。
                </p>
              </div>
              {data?.chartTruncated && (
                <span className="text-xs text-muted">
                  曲线仅展示最近 {chartPoints.length} 个样本
                </span>
              )}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[840px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-muted">
                    <th className="py-2.5 pr-4 font-medium">桶时间</th>
                    <th className="py-2.5 pr-4 font-medium">CPU（m / cores）</th>
                    <th className="py-2.5 pr-4 font-medium">
                      内存（bytes / MiB / MB）
                    </th>
                    <th className="py-2.5 pr-4 font-medium">限额</th>
                    <th className="py-2.5 font-medium">原始三元组</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {samples.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-6 text-center text-xs text-muted"
                      >
                        当前筛选条件下暂无样本
                      </td>
                    </tr>
                  ) : (
                    samples.map((sample) => (
                      <tr key={`${sample.bucketSeconds}-${sample.bucketTs}`}>
                        <td className="py-2.5 pr-4 text-xs">
                          <div className="font-mono">
                            {sample.bucketIso}
                          </div>
                          <div className="text-[11px] text-muted">
                            Unix {sample.bucketTs}
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs">
                          <div>{sample.cpuMillicores} m</div>
                          <div className="text-[11px] text-muted">
                            {formatNumber(sample.cpuCores, 3)} cores
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs">
                          <div>{sample.memoryBytes} bytes</div>
                          <div className="text-[11px] text-muted">
                            {formatNumber(sample.memoryMib, 2)} MiB ·{" "}
                            {formatNumber(sample.memoryMb, 2)} MB
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-muted">
                          <div>
                            {sample.limitMemoryBytes === null ||
                            sample.limitMemoryBytes === undefined
                              ? "未设置"
                              : `${formatNumber(
                                  sample.limitMemoryBytes / (1024 * 1024),
                                  0,
                                )} MiB`}
                          </div>
                          <div className="text-[11px]">
                            {sample.limitCpus === null ||
                            sample.limitCpus === undefined
                              ? "未设置"
                              : `${formatNumber(sample.limitCpus, 2)} CPUs`}
                          </div>
                        </td>
                        <td className="py-2.5 font-mono text-[11px] text-muted">
                          {sample.rawPointJson}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                第 {pagination.page} / {Math.max(pagination.totalPages, 1)} 页 · 共{" "}
                {pagination.total} 条
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="ui-button text-xs"
                  disabled={!pagination.hasPrev || loading}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  上一页
                </button>
                <button
                  type="button"
                  className="ui-button text-xs"
                  disabled={!pagination.hasNext || loading}
                  onClick={() => setPage((value) => value + 1)}
                >
                  下一页
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
