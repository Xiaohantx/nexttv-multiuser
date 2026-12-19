"use client";

import { Suspense } from "react";
import SearchContent from "@/components/SearchContent";

export default function Search() {
  return (
    <Suspense fallback={<div role="status" className="w-full max-w-[1440px] flex flex-col gap-5 pt-5 sm:pt-6 text-sm text-muted">正在加载搜索页…</div>}>
      <SearchContent />
    </Suspense>
  );
}
