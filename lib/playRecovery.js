export function getPlaybackRecoveryActions({ title, enabledSourceCount }) {
  const trimmedTitle = typeof title === "string" ? title.trim() : "";
  if (!trimmedTitle) {
    return [{ key: "research", label: "重新搜索", href: "/search" }];
  }
  if (Number(enabledSourceCount) > 1) {
    return [{
      key: "other-sources",
      label: "搜索其他来源",
      href: `/search?q=${encodeURIComponent(trimmedTitle)}`,
    }];
  }
  return [];
}
