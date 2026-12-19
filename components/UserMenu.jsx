"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { flushPendingHistorySync } from "@/store/usePlayHistoryStore";
import { useAuthStore } from "@/store/useAuthStore";
import { getRoleLabel, isAdminRole } from "@/lib/roles";
import {
  MaterialSymbolsExpandMoreRounded,
  MaterialSymbolsPerson2OutlineRounded,
  MaterialSymbolsSettingsOutlineRounded,
} from "@/components/icons";

function getRoleBadgeClass(role) {
  if (role === "owner") {
    return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30";
  }
  if (role === "admin") {
    return "bg-primary-soft text-primary-dark border border-primary/25";
  }
  return "bg-surface-active text-muted border border-line";
}

export function UserMenu({ onNavigate }) {
  const user = useAuthStore((state) => state.user);
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (!user) return null;

  const roleLabel = getRoleLabel(user.role);
  const canAccessAdmin = isAdminRole(user.role);
  const initial = (user.username || "?").slice(0, 1).toUpperCase();

  const handleLogout = async () => {
    flushPendingHistorySync();
    setOpen(false);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    useAuthStore.getState().clearAuth();
    window.location.replace("/login");
  };

  return (
    <div className="relative pl-1" ref={menuRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`当前账户：${user.username}（${roleLabel}）`}
        className="flex min-h-10 items-center gap-2 rounded-full border border-line bg-surface-light px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-active transition-colors cursor-pointer"
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[11px] font-bold text-primary-dark">
          {initial}
        </span>
        <span className="hidden sm:inline max-w-[90px] truncate">
          {user.username}
        </span>
        <span
          className={`hidden lg:inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${getRoleBadgeClass(user.role)}`}
        >
          {roleLabel}
        </span>
        <MaterialSymbolsExpandMoreRounded
          aria-hidden="true"
          className={`text-base text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-56 overflow-hidden rounded-xl border border-line bg-surface-light shadow-soft z-[70]"
        >
          <div className="border-b border-line px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-bold text-primary-dark">
                  {initial}
                </span>
                <span className="truncate text-sm font-semibold text-ink">
                  {user.username}
                </span>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${getRoleBadgeClass(user.role)}`}
              >
                {roleLabel}
              </span>
            </div>
          </div>

          <div className="py-1.5">
            {canAccessAdmin && (
              <Link
                href="/admin"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onNavigate?.();
                }}
                className="flex items-center gap-2.5 px-3.5 py-2 text-sm text-ink hover:bg-surface-active transition-colors"
              >
                <MaterialSymbolsPerson2OutlineRounded
                  aria-hidden="true"
                  className="text-lg text-primary-dark"
                />
                <span>管理后台</span>
              </Link>
            )}

            <Link
              href="/settings"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onNavigate?.();
              }}
              className="flex items-center gap-2.5 px-3.5 py-2 text-sm text-ink hover:bg-surface-active transition-colors"
            >
              <MaterialSymbolsSettingsOutlineRounded
                aria-hidden="true"
                className="text-lg text-muted"
              />
              <span>账户与设置</span>
            </Link>
          </div>

          <div className="border-t border-line py-1.5">
            <button
              type="button"
              role="menuitem"
              onClick={handleLogout}
              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-danger hover:bg-surface-active transition-colors cursor-pointer"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="1em"
                height="1em"
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="text-lg"
              >
                <path
                  fill="currentColor"
                  d="M5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h7v2H5v14h7v2zm11-4l-1.375-1.45l2.55-2.55H9v-2h8.175l-2.55-2.55L16 7l5 5z"
                />
              </svg>
              <span>退出登录</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
