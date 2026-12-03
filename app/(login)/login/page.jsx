"use client";

import { useActionState, useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { login } from "@/app/actions/auth";
import {
  MaterialSymbolsCheckRounded,
  MaterialSymbolsErrorRounded,
  MaterialSymbolsLoginRounded,
  MaterialSymbolsPerson2OutlineRounded,
  MaterialSymbolsVisibilityOffOutlineRounded,
  MaterialSymbolsVisibilityOutlineRounded,
  MaterialSymbolsWarningRounded,
} from "@/components/icons";

const ERROR_MESSAGES = {
  unauthenticated: "请先登录以访问",
  expired: "登录已过期，请重新登录",
};

function LoginForm() {
  const [state, formAction, isPending] = useActionState(login, undefined);
  const searchParams = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [siteInfo, setSiteInfo] = useState({
    siteName: "NextTV - 影视无限",
    siteTitle: "NextTV - 影视无限",
    announcement: "",
    allowRegistration: false,
    emailEnabled: false,
  });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/site/public", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setSiteInfo(data);
          const nextTitle = data.siteTitle || data.siteName;
          if (nextTitle) {
            document.title = nextTitle;
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const proxyError = searchParams.get("error");
  const proxyMessage = ERROR_MESSAGES[proxyError] || null;
  const resetSuccess = searchParams.get("reset") === "success";

  return (
    <div className="w-full min-h-[80vh] flex flex-col items-center justify-center page-enter">
      <div
        className={`w-full max-w-md mx-auto transition-transform ${
          state?.error ? "animate-shake" : ""
        }`}
      >
        <div className="text-center mb-8">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-2">
            欢迎回来
          </h1>
          <p className="text-gray-400 text-sm">
            登录你的账户以同步观看进度与个人收藏
          </p>
        </div>

        {siteInfo.announcement && (
          <div className="mb-4 rounded-xl border border-line bg-surface-light px-4 py-3 text-xs text-muted">
            <span className="font-semibold text-ink mr-1.5">公告：</span>
            {siteInfo.announcement}
          </div>
        )}

        <div className="bg-white border border-gray-200/80 rounded-2xl p-6 md:p-8 shadow-soft">
          <form action={formAction} className="space-y-5">
            {resetSuccess && !state?.error && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">
                <MaterialSymbolsCheckRounded className="shrink-0 text-[18px]" />
                密码已重置，请使用新密码登录
              </div>
            )}

            {proxyMessage && !state?.error && !resetSuccess && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 text-sm">
                <MaterialSymbolsWarningRounded className="shrink-0 text-[18px]" />
                {proxyMessage}
              </div>
            )}

            <div>
              <label
                htmlFor="login-username"
                className="block text-sm font-semibold text-gray-700 mb-2"
              >
                用户名 / 邮箱
              </label>
              <div className="relative">
                <input
                  id="login-username"
                  name="username"
                  type="text"
                  required
                  placeholder="请输入用户名或已绑定邮箱"
                  className="w-full px-4 py-3 pl-10 text-sm rounded-xl border border-gray-200 bg-gray-50 focus:ring-primary/40 focus:border-primary text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:bg-white transition-all"
                  autoFocus
                  autoComplete="username"
                  autoCapitalize="none"
                  disabled={isPending}
                />
                <MaterialSymbolsPerson2OutlineRounded
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-gray-400"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-semibold text-gray-700"
                >
                  密码
                </label>
                {siteInfo.emailEnabled && (
                  <Link
                    href="/forgot-password"
                    className="text-xs font-medium text-primary-dark hover:underline"
                  >
                    忘记密码？
                  </Link>
                )}
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  required
                  placeholder="请输入密码"
                  className={`w-full px-4 py-3 pr-12 text-sm rounded-xl border ${
                    state?.error
                      ? "border-red-300 bg-red-50/50 focus:ring-red-300/40 focus:border-red-400"
                      : "border-gray-200 bg-gray-50 focus:ring-primary/40 focus:border-primary"
                  } text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:bg-white transition-all`}
                  autoComplete="current-password"
                  disabled={isPending}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center size-11 rounded-lg text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
                  tabIndex={-1}
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                >
                  {showPassword ? (
                    <MaterialSymbolsVisibilityOffOutlineRounded className="text-lg" />
                  ) : (
                    <MaterialSymbolsVisibilityOutlineRounded className="text-lg" />
                  )}
                </button>
              </div>

              {state?.error && (
                <div className="mt-2">
                  <p className="text-xs text-red-500 flex items-center gap-1">
                    <MaterialSymbolsErrorRounded className="text-[14px]" />
                    {state.error}
                  </p>
                </div>
              )}
            </div>

            <button
              id="login-submit"
              type="submit"
              disabled={isPending}
              className="w-full py-3 bg-primary hover:bg-primary-dark disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 cursor-pointer btn-press"
            >
              {isPending ? (
                <>
                  <svg
                    className="animate-spin h-4 w-4 text-white"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    />
                  </svg>
                  验证中…
                </>
              ) : (
                <>
                  <MaterialSymbolsLoginRounded className="text-xl" />
                  登 录
                </>
              )}
            </button>

            {siteInfo.allowRegistration && (
              <Link
                href="/register"
                className="w-full py-2.5 border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-800 rounded-xl text-sm font-semibold transition-all flex items-center justify-center"
              >
                注册新账户
              </Link>
            )}
          </form>
        </div>

        <p className="text-center text-xs text-gray-400 mt-6">
          {siteInfo.siteName}
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
