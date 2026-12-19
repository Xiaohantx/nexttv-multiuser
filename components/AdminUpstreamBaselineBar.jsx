"use client";

const UPSTREAM_URL_PREFIX = "https://github.com/SeqCrafter/NextTV/";

function isSafeUpstreamUrl(url) {
  return typeof url === "string" && url.startsWith(UPSTREAM_URL_PREFIX);
}

export default function AdminUpstreamBaselineBar({ state, data }) {
  let displayText = "正在读取…";
  let externalUrl = null;

  if (state === "loading") {
    displayText = "正在读取…";
  } else if (state === "unrecorded") {
    displayText = "未记录";
  } else if (state === "tag") {
    const tag = typeof data?.tag === "string" ? data.tag.trim() : "";
    if (tag && isSafeUpstreamUrl(data?.url)) {
      displayText =
        typeof data?.displayText === "string" && data.displayText.trim()
          ? data.displayText
          : tag;
      externalUrl = data.url;
    } else {
      displayText = "版本信息暂不可用";
    }
  } else if (state === "commit") {
    const commit = typeof data?.commit === "string" ? data.commit.trim() : "";
    const shortCommit =
      typeof data?.shortCommit === "string" && data.shortCommit.trim()
        ? data.shortCommit.trim()
        : commit.slice(0, 7);
    const text =
      typeof data?.displayText === "string" && data.displayText.trim()
        ? data.displayText
        : shortCommit
          ? `提交 ${shortCommit}`
          : "";
    if (text && isSafeUpstreamUrl(data?.url)) {
      displayText = text;
      externalUrl = data.url;
    } else {
      displayText = "版本信息暂不可用";
    }
  } else {
    displayText = "版本信息暂不可用";
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-surface-light px-4 py-2.5 text-sm">
      <span className="font-medium text-ink">NextTV 上游版本</span>
      <span
        className={
          externalUrl ? "text-ink" : "text-muted"
        }
        role="status"
        aria-live="polite"
      >
        {displayText}
      </span>
      {externalUrl && (
        <a
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary-dark underline underline-offset-2 hover:text-primary focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-surface-light"
        >
          查看上游记录
        </a>
      )}
    </div>
  );
}
