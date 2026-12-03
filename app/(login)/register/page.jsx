"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MaterialSymbolsErrorRounded,
  MaterialSymbolsPerson2OutlineRounded,
  MaterialSymbolsVisibilityOffOutlineRounded,
  MaterialSymbolsVisibilityOutlineRounded,
} from "@/components/icons";

export default function RegisterPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [infoTip, setInfoTip] = useState("");
  const [pending, setPending] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [siteInfo, setSiteInfo] = useState({
    siteName: "NextTV - 影视无限",
    siteTitle: "NextTV - 影视无限",
    allowRegistration: false,
    requireEmailVerification: true,
    emailEnabled: false,
    loaded: false,
  });

  useEffect(() => {
    fetch("/api/site/public", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setSiteInfo({
            siteName: data.siteName || "NextTV - 影视无限",
            siteTitle: data.siteTitle || data.siteName || "NextTV - 影视无限",
            allowRegistration: Boolean(data.allowRegistration),
            requireEmailVerification:
              data.requireEmailVerification !== false,
            emailEnabled: Boolean(data.emailEnabled),
            loaded: true,
          });
          const nextTitle = data.siteTitle || data.siteName;
          if (nextTitle) {
            document.title = `注册 - ${nextTitle}`;
          }
        } else {
          setSiteInfo((prev) => ({ ...prev, loaded: true }));
        }
      })
      .catch(() => setSiteInfo((prev) => ({ ...prev, loaded: true })));
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const needEmailVerification =
    siteInfo.requireEmailVerification && siteInfo.emailEnabled;

  const handleSendCode = async () => {
    setError("");
    setInfoTip("");
    if (!email.trim()) {
      setError("请先输入邮箱地址");
      return;
    }
    setSendingCode(true);
    try {
      const res = await fetch("/api/auth/send-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), purpose: "register" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "验证码发送失败");
        return;
      }
      setCooldown(data?.cooldownSeconds || 60);
      setInfoTip("验证码已发送至你的邮箱，10 分钟内有效");
    } catch {
      setError("网络错误，验证码发送失败");
    } finally {
      setSendingCode(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }
    setPending(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          password,
          email: email.trim() || undefined,
          code: needEmailVerification ? code.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "注册失败");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="w-full min-h-[80vh] flex flex-col items-center justify-center page-enter">
      <div className="w-full max-w-md mx-auto">
        <div className="text-center mb-8">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-2">
            创建账户
          </h1>
          <p className="text-gray-400 text-sm">
            注册后即可在云端保存你的观影进度与收藏
          </p>
        </div>

        <div className="bg-white border border-gray-200/80 rounded-2xl p-6 md:p-8 shadow-soft">
          {siteInfo.loaded && !siteInfo.allowRegistration ? (
            <div className="space-y-4 text-center py-4">
              <p className="text-sm text-gray-600">
                当前站点已关闭自助注册，请联系管理员在后台为你创建账户。
              </p>
              <Link
                href="/login"
                className="inline-flex items-center justify-center rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary-dark transition-colors"
              >
                返回登录
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="reg-username"
                  className="block text-sm font-semibold text-gray-700 mb-2"
                >
                  用户名
                </label>
                <div className="relative">
                  <input
                    id="reg-username"
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="2-32 位字母、数字或中文"
                    className="w-full px-4 py-3 pl-10 text-sm rounded-xl border border-gray-200 bg-gray-50 focus:ring-primary/40 focus:border-primary text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:bg-white transition-all"
                    autoComplete="username"
                    autoCapitalize="none"
                    disabled={pending}
                  />
                  <MaterialSymbolsPerson2OutlineRounded
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-gray-400"
                  />
                </div>
              </div>

              {needEmailVerification && (
                <>
                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-sm font-semibold text-gray-700 mb-2"
                    >
                      邮箱地址
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="reg-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="用于接收验证码及找回密码"
                        className="min-w-0 flex-1 px-4 py-3 text-sm rounded-xl border border-gray-200 bg-gray-50 focus:ring-primary/40 focus:border-primary text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:bg-white transition-all"
                        autoComplete="email"
                        disabled={pending}
                      />
                      <button
                        type="button"
                        onClick={handleSendCode}
                        disabled={sendingCode || cooldown > 0 || pending}
                        className="shrink-0 px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 disabled:opacity-50 text-xs font-semibold text-gray-700 transition-colors cursor-pointer"
                      >
                        {sendingCode
                          ? "发送中…"
                          : cooldown > 0
                            ? `${cooldown}s 后重试`
                            : "获取验证码"}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-code"
                      className="block text-sm font-semibold text-gray-700 mb-2"
                    >
                      邮箱验证码
                    </label>
                    <input
                      id="reg-code"
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="请输入 6 位数字验证码"
                      className="w-full px-4 py-3 text-sm rounded-xl border border-gray-200 bg-gray-50 focus:ring-primary/40 focus:border-primary text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:bg-white transition-all tracking-widest"
                      disabled={pending}
                    />
                  </div>
                </>
              )}

              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-sm font-semibold text-gray-700 mb-2"
                >
                  密码
                </label>
                <div className="relative">
                  <input
                    id="reg-password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={4}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 4 位密码"
                    className="w-full px-4 py-3 pr-12 text-sm rounded-xl border border-gray-200 bg-gray-50 focus:ring-primary/40 focus:border-primary text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:bg-white transition-all"
                    autoComplete="new-password"
                    disabled={pending}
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
              </div>

              <div>
                <label
                  htmlFor="reg-confirm"
                  className="block text-sm font-semibold text-gray-700 mb-2"
                >
                  确认密码
                </label>
                <input
                  id="reg-confirm"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={4}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="再次输入密码"
                  className="w-full px-4 py-3 text-sm rounded-xl border border-gray-200 bg-gray-50 focus:ring-primary/40 focus:border-primary text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:bg-white transition-all"
                  autoComplete="new-password"
                  disabled={pending}
                />
              </div>

              {infoTip && !error && (
                <p className="text-xs text-emerald-600">{infoTip}</p>
              )}

              {error && (
                <p className="text-xs text-red-500 flex items-center gap-1">
                  <MaterialSymbolsErrorRounded className="text-[14px]" />
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={pending}
                className="w-full py-3 bg-primary hover:bg-primary-dark disabled:opacity-40 text-white rounded-xl text-sm font-bold transition-all cursor-pointer btn-press"
              >
                {pending ? "注册中…" : "注 册"}
              </button>
            </form>
          )}

          {siteInfo.allowRegistration && (
            <div className="mt-5 border-t border-gray-100 pt-4 text-center text-xs text-gray-500">
              已有账户？{" "}
              <Link
                href="/login"
                className="font-semibold text-primary-dark hover:underline"
              >
                返回登录
              </Link>
            </div>
          )}
        </div>

        <p className="text-center text-xs text-gray-400 mt-6">
          {siteInfo.siteName}
        </p>
      </div>
    </div>
  );
}
