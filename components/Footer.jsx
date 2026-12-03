"use client";

import Image from "next/image";
import { useAuthStore } from "@/store/useAuthStore";

export function Footer() {
  const siteConfig = useAuthStore((state) => state.siteConfig);
  const displayName =
    siteConfig?.siteName && siteConfig.siteName !== "NextTV - 影视无限"
      ? siteConfig.siteName
      : "NextTV";
  const subtitle = siteConfig?.siteSubtitle || "让观影回归简单";

  return (
    <footer className="mt-auto w-full border-t border-line">
      <div className="max-w-[1504px] mx-auto px-4 sm:px-6 xl:px-8 py-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <Image src="/logo.png" alt="" width={20} height={24} className="h-6 w-auto object-contain opacity-70" />
          <div>
            <p className="text-sm font-semibold text-ink">
              {displayName}{" "}
              {subtitle && (
                <span className="ml-2 font-normal text-muted">{subtitle}</span>
              )}
            </p>
            <p className="mt-1 text-xs text-muted">
              © 2026 {displayName} · 多端影视聚合平台
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
