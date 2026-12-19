"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatedDialog } from "@/components/AnimatedDialog";
import AdminUpstreamBaselineBar from "@/components/AdminUpstreamBaselineBar";
import { Select } from "@/components/Select";
import { useAuthStore } from "@/store/useAuthStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { DEFAULT_DANMAKU_SOURCES, DEFAULT_VIDEO_SOURCES } from "@/lib/constants";
import { getRoleLabel, isAdminRole, isOwnerRole } from "@/lib/roles";
import {
  MaterialSymbolsAdd,
  MaterialSymbolsArrowDownwardRounded,
  MaterialSymbolsArrowUpwardRounded,
  MaterialSymbolsCloseRounded,
  MaterialSymbolsDeleteOutlineRounded,
  MaterialSymbolsDownload2Outline,
  MaterialSymbolsEditSquareOutline,
  MaterialSymbolsHistoryRounded,
  MaterialSymbolsSearchRounded,
  MaterialSymbolsUploadFileOutlineRounded,
} from "@/components/icons";

const fieldClassName =
  "min-h-11 w-full rounded-lg border border-line bg-background-light px-3 py-2 text-base text-ink placeholder:text-muted focus:bg-surface-light focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-surface-light";

const UPSTREAM_URL_PREFIX = "https://github.com/SeqCrafter/NextTV/";

function classifyUpstreamVersion(data) {
  const hasSafeUrl =
    typeof data?.url === "string" && data.url.startsWith(UPSTREAM_URL_PREFIX);
  if (
    data?.status === "tag" &&
    typeof data.tag === "string" &&
    data.tag &&
    hasSafeUrl
  ) {
    return { state: "tag", data };
  }
  if (
    data?.status === "commit" &&
    typeof data.commit === "string" &&
    data.commit &&
    hasSafeUrl
  ) {
    return { state: "commit", data };
  }
  if (data?.status === "unrecorded") {
    return { state: "unrecorded", data };
  }
  return { state: "error", data: null };
}

const Modal = ({ isOpen, onClose, title, children }) => {
  const titleId = useId();
  return (
    <AnimatedDialog
      isOpen={isOpen}
      onClose={onClose}
      closeOnBackdrop={false}
      labelledBy={titleId}
      overlayClassName="fixed inset-0 z-[60] flex items-end justify-center bg-ink/40 px-2 pt-4 backdrop-blur-sm sm:items-center sm:p-4"
      className="flex max-h-[calc(100dvh-1rem)] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-surface-light text-ink shadow-soft sm:max-h-[90dvh] sm:rounded-2xl"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2.5 sm:px-5">
        <h2 id={titleId} className="font-display text-lg font-semibold">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={`关闭${title}`}
          className="ui-button ui-icon-button border-0 bg-transparent text-muted hover:text-ink"
        >
          <MaterialSymbolsCloseRounded aria-hidden="true" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </AnimatedDialog>
  );
};

export default function AdminPage() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const hydrated = useAuthStore((state) => state.hydrated);

  const [activeTab, setActiveTab] = useState("sources");
  const [loading, setLoading] = useState(true);
  const [upstreamVersion, setUpstreamVersion] = useState({
    state: "loading",
    data: null,
  });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState({ type: "", text: "" });

  const [config, setConfig] = useState({
    siteName: "NextTV - 影视无限",
    siteTitle: "NextTV - 影视无限",
    siteSubtitle: "让观影回归简单",
    announcement: "",
    allowRegistration: false,
    requireEmailVerification: true,
    allowUserCustomSources: false,
    videoSources: [],
    danmakuSources: [],
    doubanProxy: "https://movie.douban.cmliussss.com",
    doubanImageProxy: "img.doubanio.cmliussss.com",
  });

  const [smtpStatus, setSmtpStatus] = useState({
    configured: false,
    host: null,
    port: 465,
    secure: true,
    userMasked: "",
    from: null,
  });
  const [testEmailTo, setTestEmailTo] = useState("");
  const [testingEmail, setTestingEmail] = useState(false);

  const [users, setUsers] = useState([]);
  const [searchVideo, setSearchVideo] = useState("");

  // Source modal
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [editingVideo, setEditingVideo] = useState(null);
  const [videoForm, setVideoForm] = useState({
    name: "",
    key: "",
    url: "",
    description: "",
  });

  const [showDanmakuModal, setShowDanmakuModal] = useState(false);
  const [editingDanmaku, setEditingDanmaku] = useState(null);
  const [danmakuForm, setDanmakuForm] = useState({ name: "", url: "" });

  // User modals
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [createUserForm, setCreateUserForm] = useState({
    username: "",
    password: "",
    role: "user",
  });

  const [resetUserTarget, setResetUserTarget] = useState(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");

  useEffect(() => {
    if (hydrated && user && !isAdminRole(user.role)) {
      router.replace("/");
    }
  }, [hydrated, user, router]);

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => setNotice({ type: "", text: "" }), 3500);
  };

  const loadAdminData = async () => {
    setLoading(true);
    try {
      const [cfgRes, usersRes] = await Promise.all([
        fetch("/api/admin/config", { cache: "no-store" }),
        fetch("/api/admin/users", { cache: "no-store" }),
      ]);
      if (cfgRes.status === 403 || usersRes.status === 403) {
        router.replace("/");
        return;
      }
      if (cfgRes.ok) {
        const cfgData = await cfgRes.json();
        if (cfgData.siteConfig) setConfig(cfgData.siteConfig);
        if (cfgData.smtpStatus) setSmtpStatus(cfgData.smtpStatus);
      }
      if (usersRes.ok) {
        const uData = await usersRes.json();
        setUsers(uData.users || []);
      }
    } catch {
      showNotice("error", "加载管理数据失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!hydrated || !isAdminRole(user?.role)) return;
    // 管理数据需在客户端水合后异步拉取，加载态在请求前后切换
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAdminData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, user?.role]);

  useEffect(() => {
    if (!hydrated || !isAdminRole(user?.role)) return;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    let active = true;

    const loadUpstreamVersion = async () => {
      try {
        const res = await fetch("/api/admin/upstream-version", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (res.status === 401) {
          router.replace("/login");
          if (active) setUpstreamVersion({ state: null, data: null });
          return;
        }
        if (res.status === 403) {
          router.replace("/");
          if (active) setUpstreamVersion({ state: null, data: null });
          return;
        }
        if (!res.ok) {
          if (active) setUpstreamVersion({ state: "error", data: null });
          return;
        }
        const data = await res.json();
        if (!active) return;
        setUpstreamVersion(classifyUpstreamVersion(data));
      } catch {
        if (active) setUpstreamVersion({ state: "error", data: null });
      } finally {
        clearTimeout(timeoutId);
      }
    };

    loadUpstreamVersion();

    return () => {
      active = false;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [hydrated, user?.role, router]);

  const persistConfig = async (nextConfig) => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextConfig),
      });
      const data = await res.json();
      if (!res.ok) {
        showNotice("error", data?.error || "保存配置失败");
        return false;
      }
      setConfig(data.siteConfig);
      if (data.smtpStatus) setSmtpStatus(data.smtpStatus);
      useAuthStore.getState().setSiteConfig(data.siteConfig);
      useSettingsStore.getState().applySiteConfig(data.siteConfig, null);
      const nextTitle = data.siteConfig?.siteTitle || data.siteConfig?.siteName;
      if (nextTitle) {
        document.title = nextTitle;
      }
      showNotice("success", "配置已保存并全站生效");
      return true;
    } catch {
      showNotice("error", "网络错误，保存失败");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleToggleConfigFlag = async (key, value) => {
    const nextConfig = { ...config, [key]: value };
    setConfig(nextConfig);
    await persistConfig(nextConfig);
  };

  const handleSendTestEmail = async (e) => {
    e.preventDefault();
    if (!testEmailTo.trim()) return;
    setTestingEmail(true);
    try {
      const res = await fetch("/api/admin/smtp-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: testEmailTo.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        showNotice("error", data?.error || "测试邮件发送失败");
        return;
      }
      showNotice("success", `测试邮件已成功发送至 ${testEmailTo.trim()}`);
    } catch {
      showNotice("error", "网络错误，测试邮件发送失败");
    } finally {
      setTestingEmail(false);
    }
  };

  const handleMoveVideo = (id, dir) => {
    const list = [...config.videoSources];
    const idx = list.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const nextIdx = dir === "up" ? idx - 1 : idx + 1;
    if (nextIdx < 0 || nextIdx >= list.length) return;
    [list[idx], list[nextIdx]] = [list[nextIdx], list[idx]];
    setConfig({ ...config, videoSources: list });
  };

  const handleVideoModalSubmit = (e) => {
    e.preventDefault();
    if (editingVideo) {
      setConfig({
        ...config,
        videoSources: config.videoSources.map((s) =>
          s.id === editingVideo.id ? { ...s, ...videoForm } : s,
        ),
      });
    } else {
      setConfig({
        ...config,
        videoSources: [
          ...config.videoSources,
          {
            ...videoForm,
            id: Date.now().toString(),
            enabled: true,
            type: "video",
          },
        ],
      });
    }
    setShowVideoModal(false);
  };

  const handleDanmakuModalSubmit = (e) => {
    e.preventDefault();
    if (editingDanmaku) {
      setConfig({
        ...config,
        danmakuSources: config.danmakuSources.map((s) =>
          s.id === editingDanmaku.id ? { ...s, ...danmakuForm } : s,
        ),
      });
    } else {
      setConfig({
        ...config,
        danmakuSources: [
          ...config.danmakuSources,
          {
            ...danmakuForm,
            id: Date.now().toString(),
            enabled: true,
            type: "danmaku",
          },
        ],
      });
    }
    setShowDanmakuModal(false);
  };

  const handleExportJson = () => {
    const payload = {
      videoSources: config.videoSources,
      danmakuSources: config.danmakuSources,
      exportDate: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `NextTV-admin-sources-${new Date().toISOString().split("T")[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportJson = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json";
    input.onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.target?.result || "{}"));
          const nextVideos = Array.isArray(parsed.videoSources)
            ? parsed.videoSources
                .map((s, idx) => ({
                  id: String(s.id || `${Date.now()}_${idx}`),
                  name: s.name || s.Name || "",
                  key: s.key || s.Key || `src_${idx}`,
                  url: s.url || s.URL || "",
                  description: s.description || s.Description || "",
                  enabled: s.enabled !== false,
                  type: "video",
                }))
                .filter((s) => s.name && s.url)
            : config.videoSources;
          const nextDanmaku = Array.isArray(parsed.danmakuSources)
            ? parsed.danmakuSources
                .map((s, idx) => ({
                  id: String(s.id || `dm_${Date.now()}_${idx}`),
                  name: s.name || s.Name || "",
                  url: s.url || s.URL || "",
                  enabled: s.enabled !== false,
                  type: "danmaku",
                }))
                .filter((s) => s.name && s.url)
            : config.danmakuSources;
          setConfig({
            ...config,
            videoSources: nextVideos,
            danmakuSources: nextDanmaku,
          });
          showNotice("success", "已导入到草稿，请点击「保存并同步全站」生效");
        } catch {
          showNotice("error", "JSON 文件格式无效");
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createUserForm),
      });
      const data = await res.json();
      if (!res.ok) {
        showNotice("error", data?.error || "创建账户失败");
        return;
      }
      setShowCreateUser(false);
      setCreateUserForm({ username: "", password: "", role: "user" });
      showNotice("success", `已创建账户 ${data.user.username}`);
      loadAdminData();
    } catch {
      showNotice("error", "创建账户失败");
    }
  };

  const handleUpdateUser = async (targetId, patch, successMsg) => {
    try {
      const res = await fetch(`/api/admin/users/${targetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        showNotice("error", data?.error || "操作失败");
        return false;
      }
      showNotice("success", successMsg || "已更新");
      loadAdminData();
      return true;
    } catch {
      showNotice("error", "网络请求失败");
      return false;
    }
  };

  const handleDeleteUser = async (target) => {
    if (
      !window.confirm(
        `确定删除账户「${target.username}」吗？该用户的播放记录和收藏将被清空。`,
      )
    ) {
      return;
    }
    try {
      const res = await fetch(`/api/admin/users/${target.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        showNotice("error", data?.error || "删除失败");
        return;
      }
      showNotice("success", `已删除账户 ${target.username}`);
      loadAdminData();
    } catch {
      showNotice("error", "删除失败");
    }
  };

  if (!hydrated || (user && !isAdminRole(user.role))) {
    return (
      <div className="mx-auto w-full max-w-6xl py-12 text-center text-sm text-muted">
        正在验证管理员权限…
      </div>
    );
  }

  const filteredVideos = config.videoSources.filter(
    (s) =>
      s.name.toLowerCase().includes(searchVideo.toLowerCase()) ||
      s.url.toLowerCase().includes(searchVideo.toLowerCase()),
  );

  const doubanProxyOptions = [
    { value: "https://movie.douban.com", label: "直连", description: "movie.douban.com" },
    { value: "https://movie.douban.cmliussss.net", label: "腾讯云 CDN", description: "cmliussss.net" },
    { value: "https://movie.douban.cmliussss.com", label: "阿里云 CDN", description: "cmliussss.com" },
  ];

  const doubanImageProxyOptions = [
    { value: "server", label: "服务器转发", description: "通过本站转发图片" },
    { value: "img.doubanio.cmliussss.net", label: "腾讯云 CDN", description: "cmliussss.net" },
    { value: "img.doubanio.cmliussss.com", label: "阿里云 CDN", description: "cmliussss.com" },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl py-4 text-ink sm:py-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">网站管理后台</h1>
          <p className="mt-1 text-xs text-muted">
            统一配置全站数据源、网站参数与用户账户（当前管理员：{user?.username}）
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {notice.text && (
            <div
              role="status"
              className={`rounded-xl border px-3.5 py-2 text-xs font-medium ${
                notice.type === "error"
                  ? "border-danger/30 bg-red-50 text-danger"
                  : "border-primary/40 bg-primary-soft text-primary-dark"
              }`}
            >
              {notice.text}
            </div>
          )}
          <Link href="/admin/usage" className="ui-button">
            <MaterialSymbolsHistoryRounded className="text-lg" />
            用量监控
          </Link>
        </div>
      </header>

      {hydrated && isAdminRole(user?.role) && upstreamVersion.state && (
        <AdminUpstreamBaselineBar
          state={upstreamVersion.state}
          data={upstreamVersion.data}
        />
      )}

      <div className="mb-6 flex flex-wrap gap-2 border-b border-line pb-3">
        {[
          { id: "sources", label: `数据源配置 (${config.videoSources.length})` },
          { id: "site", label: "网站基础配置" },
          { id: "users", label: `账户管理 (${users.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            aria-pressed={activeTab === tab.id}
            className="filter-chip"
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="rounded-xl bg-surface-light p-8 text-center text-sm text-muted">
          正在加载管理配置…
        </div>
      ) : (
        <>
          {activeTab === "sources" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-light p-4 sm:p-5">
                <div>
                  <h2 className="text-base font-semibold">全站数据源与代理配置</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    修改下方列表后，请点击右侧「保存并同步全站」使所有用户生效。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleImportJson}
                    className="ui-button"
                  >
                    <MaterialSymbolsUploadFileOutlineRounded className="text-lg" />
                    导入 JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="ui-button"
                  >
                    <MaterialSymbolsDownload2Outline className="text-lg" />
                    导出 JSON
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => persistConfig(config)}
                    className="ui-button ui-button-primary"
                  >
                    {saving ? "保存中…" : "保存并同步全站"}
                  </button>
                </div>
              </div>

              {/* Douban Proxies */}
              <div className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-4">
                <h3 className="text-base font-semibold">豆瓣全局代理</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted">
                      豆瓣 API 代理
                    </label>
                    <Select
                      id="admin-douban-proxy"
                      value={config.doubanProxy}
                      options={doubanProxyOptions}
                      onChange={(val) =>
                        setConfig({ ...config, doubanProxy: val })
                      }
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted">
                      豆瓣图片代理
                    </label>
                    <Select
                      id="admin-douban-image-proxy"
                      value={config.doubanImageProxy}
                      options={doubanImageProxyOptions}
                      onChange={(val) =>
                        setConfig({ ...config, doubanImageProxy: val })
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Danmaku Sources */}
              <div className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold">全站弹幕源</h3>
                    <p className="text-xs text-muted">
                      支持配置多个弹幕接口，播放与搜索将按顺序自动回退尝试
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setConfig({
                          ...config,
                          danmakuSources: DEFAULT_DANMAKU_SOURCES,
                        })
                      }
                      className="ui-button"
                    >
                      恢复默认
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDanmaku(null);
                        setDanmakuForm({ name: "", url: "" });
                        setShowDanmakuModal(true);
                      }}
                      className="ui-button ui-button-primary"
                    >
                      <MaterialSymbolsAdd className="text-lg" />
                      添加弹幕源
                    </button>
                  </div>
                </div>
                {config.danmakuSources.length > 0 ? (
                  <ul className="divide-y divide-line">
                    {config.danmakuSources.map((s) => (
                      <li
                        key={s.id}
                        className="flex items-center justify-between gap-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold">{s.name}</div>
                          <div className="truncate font-mono text-xs text-muted">
                            {s.url}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setConfig({
                                ...config,
                                danmakuSources: config.danmakuSources.map((x) =>
                                  x.id === s.id
                                    ? { ...x, enabled: !x.enabled }
                                    : x,
                                ),
                              })
                            }
                            className="ui-button text-xs"
                          >
                            {s.enabled ? "已启用" : "已停用"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDanmaku(s);
                              setDanmakuForm({ name: s.name, url: s.url });
                              setShowDanmakuModal(true);
                            }}
                            className="ui-button ui-icon-button"
                            aria-label="编辑弹幕源"
                          >
                            <MaterialSymbolsEditSquareOutline className="text-lg" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfig({
                                ...config,
                                danmakuSources: config.danmakuSources.filter(
                                  (x) => x.id !== s.id,
                                ),
                              })
                            }
                            className="ui-button ui-icon-button text-danger"
                            aria-label="删除弹幕源"
                          >
                            <MaterialSymbolsDeleteOutlineRounded className="text-lg" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted">暂未配置弹幕源</p>
                )}
              </div>

              {/* Video Sources */}
              <div className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-semibold">
                    全站视频源（{config.videoSources.length}）
                  </h3>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm("确定将视频源恢复为内置默认列表吗？")) {
                          setConfig({
                            ...config,
                            videoSources: DEFAULT_VIDEO_SOURCES,
                          });
                        }
                      }}
                      className="ui-button"
                    >
                      恢复默认源
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVideo(null);
                        setVideoForm({ name: "", key: "", url: "", description: "" });
                        setShowVideoModal(true);
                      }}
                      className="ui-button ui-button-primary"
                    >
                      <MaterialSymbolsAdd className="text-lg" />
                      添加视频源
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <MaterialSymbolsSearchRounded
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    type="search"
                    className={`${fieldClassName} pl-10`}
                    placeholder="按名称或 URL 筛选视频源"
                    value={searchVideo}
                    onChange={(e) => setSearchVideo(e.target.value)}
                  />
                </div>

                <ul className="divide-y divide-line">
                  {filteredVideos.map((source) => {
                    const idx = config.videoSources.indexOf(source);
                    return (
                      <li
                        key={source.id}
                        className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold">
                              {source.name}
                            </span>
                            <span className="rounded bg-surface-active px-1.5 py-0.5 font-mono text-[11px] text-muted">
                              {source.key}
                            </span>
                            <span
                              className={`text-xs ${
                                source.enabled ? "text-primary-dark" : "text-muted"
                              }`}
                            >
                              {source.enabled ? "已启用" : "已停用"}
                            </span>
                          </div>
                          <p className="truncate font-mono text-xs text-muted">
                            {source.url}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setConfig({
                                ...config,
                                videoSources: config.videoSources.map((s) =>
                                  s.id === source.id
                                    ? { ...s, enabled: !s.enabled }
                                    : s,
                                ),
                              })
                            }
                            className="ui-button text-xs"
                          >
                            {source.enabled ? "停用" : "启用"}
                          </button>
                          <button
                            type="button"
                            disabled={idx <= 0}
                            onClick={() => handleMoveVideo(source.id, "up")}
                            className="ui-button ui-icon-button"
                            aria-label="上移"
                          >
                            <MaterialSymbolsArrowUpwardRounded className="text-lg" />
                          </button>
                          <button
                            type="button"
                            disabled={idx >= config.videoSources.length - 1}
                            onClick={() => handleMoveVideo(source.id, "down")}
                            className="ui-button ui-icon-button"
                            aria-label="下移"
                          >
                            <MaterialSymbolsArrowDownwardRounded className="text-lg" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingVideo(source);
                              setVideoForm({
                                name: source.name || "",
                                key: source.key || "",
                                url: source.url || "",
                                description: source.description || "",
                              });
                              setShowVideoModal(true);
                            }}
                            className="ui-button ui-icon-button"
                            aria-label="编辑"
                          >
                            <MaterialSymbolsEditSquareOutline className="text-lg" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfig({
                                ...config,
                                videoSources: config.videoSources.filter(
                                  (s) => s.id !== source.id,
                                ),
                              })
                            }
                            className="ui-button ui-icon-button text-danger"
                            aria-label="删除"
                          >
                            <MaterialSymbolsDeleteOutlineRounded className="text-lg" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          )}

          {activeTab === "site" && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  persistConfig(config);
                }}
                className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-5"
              >
                <div>
                  <h2 className="text-base font-semibold">网站基础设置</h2>
                  <p className="mt-1 text-xs text-muted">
                    配置网页标签标题、品牌名称、副标题、公告以及注册和邮箱验证策略
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      网站名称（导航栏 / 页脚展示）
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={64}
                      className={fieldClassName}
                      value={config.siteName}
                      onChange={(e) =>
                        setConfig({ ...config, siteName: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      网页标签标题（浏览器 Title）
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      className={fieldClassName}
                      placeholder="留空则默认使用网站名称"
                      value={config.siteTitle || ""}
                      onChange={(e) =>
                        setConfig({ ...config, siteTitle: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium">
                    网站副标题（页脚标语）
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    className={fieldClassName}
                    placeholder="例如：让观影回归简单"
                    value={config.siteSubtitle ?? ""}
                    onChange={(e) =>
                      setConfig({ ...config, siteSubtitle: e.target.value })
                    }
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium">
                    全站公告（留空则不显示）
                  </label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    className={`${fieldClassName} resize-none`}
                    placeholder="可选，将展示在首页顶部与登录页"
                    value={config.announcement}
                    onChange={(e) =>
                      setConfig({ ...config, announcement: e.target.value })
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
                  <div>
                    <span className="text-sm font-medium">开放用户自助注册</span>
                    <p className="text-xs text-muted">
                      关闭时仅管理员可创建新账户；开启后登录页会立即显示注册按钮（切换即时生效）
                    </p>
                  </div>
                  <label className="inline-flex size-11 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      role="switch"
                      className="peer sr-only"
                      disabled={saving}
                      checked={Boolean(config.allowRegistration)}
                      onChange={(e) =>
                        handleToggleConfigFlag("allowRegistration", e.target.checked)
                      }
                    />
                    <span
                      aria-hidden="true"
                      className="relative h-6 w-10 rounded-full bg-line peer-checked:bg-primary"
                    >
                      <span
                        className={`absolute left-1 top-1 size-4 rounded-full bg-surface-light transition-transform ${
                          config.allowRegistration
                            ? "translate-x-4"
                            : "translate-x-0"
                        }`}
                      />
                    </span>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
                  <div>
                    <span className="text-sm font-medium">
                      注册时强制验证邮箱
                    </span>
                    <p className="text-xs text-muted">
                      开启后新用户注册需通过邮箱验证码校验，同时支持已绑定邮箱自助找回密码（切换即时生效）
                    </p>
                  </div>
                  <label className="inline-flex size-11 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      role="switch"
                      className="peer sr-only"
                      disabled={saving}
                      checked={config.requireEmailVerification !== false}
                      onChange={(e) =>
                        handleToggleConfigFlag(
                          "requireEmailVerification",
                          e.target.checked,
                        )
                      }
                    />
                    <span
                      aria-hidden="true"
                      className="relative h-6 w-10 rounded-full bg-line peer-checked:bg-primary"
                    >
                      <span
                        className={`absolute left-1 top-1 size-4 rounded-full bg-surface-light transition-transform ${
                          config.requireEmailVerification !== false
                            ? "translate-x-4"
                            : "translate-x-0"
                        }`}
                      />
                    </span>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
                  <div>
                    <span className="text-sm font-medium">
                      允许普通用户在本地覆盖数据源
                    </span>
                    <p className="text-xs text-muted">
                      建议保持关闭，由管理员统一管理全站视频源、弹幕源与豆瓣代理（切换即时生效）
                    </p>
                  </div>
                  <label className="inline-flex size-11 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      role="switch"
                      className="peer sr-only"
                      disabled={saving}
                      checked={Boolean(config.allowUserCustomSources)}
                      onChange={(e) =>
                        handleToggleConfigFlag(
                          "allowUserCustomSources",
                          e.target.checked,
                        )
                      }
                    />
                    <span
                      aria-hidden="true"
                      className="relative h-6 w-10 rounded-full bg-line peer-checked:bg-primary"
                    >
                      <span
                        className={`absolute left-1 top-1 size-4 rounded-full bg-surface-light transition-transform ${
                          config.allowUserCustomSources
                            ? "translate-x-4"
                            : "translate-x-0"
                        }`}
                      />
                    </span>
                  </label>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="ui-button ui-button-primary"
                  >
                    {saving ? "保存中…" : "保存网站配置"}
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleSendTestEmail}
                className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold">
                      邮箱服务（SMTP）状态与发信测试
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      发信凭据由服务端环境变量安全托管，不会暴露在前端或代码仓库中
                    </p>
                  </div>
                  {smtpStatus.configured ? (
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      已配置：
                      {smtpStatus.provider === "resend"
                        ? "Resend HTTPS (443)"
                        : `${smtpStatus.host}:${smtpStatus.port} (${smtpStatus.secure ? "SSL" : "STARTTLS"})`}{" "}
                      · {smtpStatus.userMasked}
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                      未配置 SMTP 环境变量
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="email"
                    required
                    className={`${fieldClassName} sm:max-w-xs`}
                    placeholder="输入接收测试邮件的邮箱"
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                    disabled={!smtpStatus.configured || testingEmail}
                  />
                  <button
                    type="submit"
                    disabled={!smtpStatus.configured || testingEmail}
                    className="ui-button"
                  >
                    {testingEmail ? "发送中…" : "发送测试邮件"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {activeTab === "users" && (
            <div className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">用户账户列表</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    每个账户独立保存观看进度、收藏与搜索历史
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateUser(true)}
                  className="ui-button ui-button-primary"
                >
                  <MaterialSymbolsAdd className="text-lg" />
                  新建账户
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-muted">
                      <th className="py-2.5 pr-4 font-medium">用户名</th>
                      <th className="py-2.5 pr-4 font-medium">邮箱</th>
                      <th className="py-2.5 pr-4 font-medium">角色</th>
                      <th className="py-2.5 pr-4 font-medium">状态</th>
                      <th className="py-2.5 pr-4 font-medium">进度 / 收藏</th>
                      <th className="py-2.5 pr-4 font-medium">创建时间</th>
                      <th className="py-2.5 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {users.map((u) => {
                      const actorIsOwner = isOwnerRole(user?.role);
                      const canManageRoleAndStatus =
                        u.role !== "owner" &&
                        (actorIsOwner || u.role === "user");
                      const canResetPassword =
                        actorIsOwner || u.role === "user" || u.id === user?.id;
                      const canDeleteTarget =
                        u.id !== user?.id &&
                        u.role !== "owner" &&
                        (actorIsOwner || u.role === "user");

                      return (
                      <tr key={u.id}>
                        <td className="py-3 pr-4 font-semibold">
                          {u.username}
                          {u.id === user?.id && (
                            <span className="ml-1.5 text-xs font-normal text-muted">
                              （当前）
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-xs text-muted">
                          {u.email ? (
                            <span className="text-ink">{u.email}</span>
                          ) : (
                            "未绑定"
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              u.role === "owner"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : isAdminRole(u.role)
                                  ? "bg-primary-soft text-primary-dark"
                                  : "bg-surface-active text-muted"
                            }`}
                          >
                            {getRoleLabel(u.role)}
                          </span>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`text-xs font-medium ${
                              u.disabled ? "text-danger" : "text-primary-dark"
                            }`}
                          >
                            {u.disabled ? "已禁用" : "正常"}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-xs text-muted">
                          {u.historyCount} 条进度 · {u.favoriteCount} 个收藏
                        </td>
                        <td className="py-3 pr-4 text-xs text-muted">
                          {new Date(u.createdAt).toLocaleDateString("zh-CN")}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {canResetPassword && (
                              <button
                                type="button"
                                onClick={() => {
                                  setResetUserTarget(u);
                                  setResetPasswordVal("");
                                }}
                                className="ui-button text-xs"
                              >
                                重置密码
                              </button>
                            )}
                            {canManageRoleAndStatus && (
                              <>
                                {actorIsOwner && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateUser(
                                        u.id,
                                        {
                                          role: u.role === "admin" ? "user" : "admin",
                                        },
                                        `已切换 ${u.username} 的角色`,
                                      )
                                    }
                                    className="ui-button text-xs"
                                  >
                                    {u.role === "admin" ? "设为普通用户" : "设为管理员"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateUser(
                                      u.id,
                                      { disabled: !u.disabled },
                                      u.disabled
                                        ? `已启用 ${u.username}`
                                        : `已禁用 ${u.username}`,
                                    )
                                  }
                                  className="ui-button text-xs"
                                >
                                  {u.disabled ? "启用" : "禁用"}
                                </button>
                              </>
                            )}
                            {canDeleteTarget && (
                              <button
                                type="button"
                                onClick={() => handleDeleteUser(u)}
                                className="ui-button text-xs text-danger"
                              >
                                删除
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Video Source Modal */}
      <Modal
        isOpen={showVideoModal}
        onClose={() => setShowVideoModal(false)}
        title={editingVideo ? "编辑视频源" : "添加视频源"}
      >
        <form
          onSubmit={handleVideoModalSubmit}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            <div>
              <label className="mb-1 block text-sm font-medium">名称 *</label>
              <input
                type="text"
                required
                className={fieldClassName}
                value={videoForm.name}
                onChange={(e) =>
                  setVideoForm({ ...videoForm, name: e.target.value })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">
                标识 Key *
              </label>
              <input
                type="text"
                required
                className={fieldClassName}
                value={videoForm.key}
                onChange={(e) =>
                  setVideoForm({ ...videoForm, key: e.target.value })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">
                接口 URL *
              </label>
              <input
                type="url"
                required
                className={fieldClassName}
                value={videoForm.url}
                onChange={(e) =>
                  setVideoForm({ ...videoForm, url: e.target.value })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">描述</label>
              <textarea
                rows={2}
                className={`${fieldClassName} resize-none`}
                value={videoForm.description}
                onChange={(e) =>
                  setVideoForm({ ...videoForm, description: e.target.value })
                }
              />
            </div>
          </div>
          <div className="flex gap-3 border-t border-line px-4 py-3 sm:px-5">
            <button
              type="button"
              onClick={() => setShowVideoModal(false)}
              className="ui-button flex-1"
            >
              取消
            </button>
            <button
              type="submit"
              className="ui-button ui-button-primary flex-1"
            >
              确定（草稿）
            </button>
          </div>
        </form>
      </Modal>

      {/* Danmaku Source Modal */}
      <Modal
        isOpen={showDanmakuModal}
        onClose={() => setShowDanmakuModal(false)}
        title={editingDanmaku ? "编辑弹幕源" : "添加弹幕源"}
      >
        <form
          onSubmit={handleDanmakuModalSubmit}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            <div>
              <label className="mb-1 block text-sm font-medium">名称 *</label>
              <input
                type="text"
                required
                className={fieldClassName}
                value={danmakuForm.name}
                onChange={(e) =>
                  setDanmakuForm({ ...danmakuForm, name: e.target.value })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">
                接口 URL *
              </label>
              <input
                type="url"
                required
                className={fieldClassName}
                value={danmakuForm.url}
                onChange={(e) =>
                  setDanmakuForm({ ...danmakuForm, url: e.target.value })
                }
              />
            </div>
          </div>
          <div className="flex gap-3 border-t border-line px-4 py-3 sm:px-5">
            <button
              type="button"
              onClick={() => setShowDanmakuModal(false)}
              className="ui-button flex-1"
            >
              取消
            </button>
            <button
              type="submit"
              className="ui-button ui-button-primary flex-1"
            >
              确定（草稿）
            </button>
          </div>
        </form>
      </Modal>

      {/* Create User Modal */}
      <Modal
        isOpen={showCreateUser}
        onClose={() => setShowCreateUser(false)}
        title="新建用户账户"
      >
        <form
          onSubmit={handleCreateUser}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            <div>
              <label className="mb-1 block text-sm font-medium">
                用户名 *
              </label>
              <input
                type="text"
                required
                className={fieldClassName}
                placeholder="2-32 位字母、数字或中文"
                value={createUserForm.username}
                onChange={(e) =>
                  setCreateUserForm({
                    ...createUserForm,
                    username: e.target.value,
                  })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">
                初始密码 *
              </label>
              <input
                type="password"
                required
                minLength={4}
                className={fieldClassName}
                placeholder="至少 4 位"
                value={createUserForm.password}
                onChange={(e) =>
                  setCreateUserForm({
                    ...createUserForm,
                    password: e.target.value,
                  })
                }
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">角色</label>
              <Select
                id="admin-create-user-role"
                value={createUserForm.role}
                options={
                  isOwnerRole(user?.role)
                    ? [
                        { value: "user", label: "普通用户" },
                        { value: "admin", label: "管理员" },
                      ]
                    : [{ value: "user", label: "普通用户" }]
                }
                onChange={(val) =>
                  setCreateUserForm({ ...createUserForm, role: val })
                }
              />
            </div>
          </div>
          <div className="flex gap-3 border-t border-line px-4 py-3 sm:px-5">
            <button
              type="button"
              onClick={() => setShowCreateUser(false)}
              className="ui-button flex-1"
            >
              取消
            </button>
            <button
              type="submit"
              className="ui-button ui-button-primary flex-1"
            >
              创建账户
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        isOpen={Boolean(resetUserTarget)}
        onClose={() => setResetUserTarget(null)}
        title={`重置密码：${resetUserTarget?.username || ""}`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!resetUserTarget) return;
            const ok = await handleUpdateUser(
              resetUserTarget.id,
              { password: resetPasswordVal },
              `已重置 ${resetUserTarget.username} 的密码`,
            );
            if (ok) setResetUserTarget(null);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="space-y-4 px-4 py-4 sm:px-5">
            <div>
              <label className="mb-1 block text-sm font-medium">
                新密码（至少 4 位）*
              </label>
              <input
                type="password"
                required
                minLength={4}
                className={fieldClassName}
                value={resetPasswordVal}
                onChange={(e) => setResetPasswordVal(e.target.value)}
              />
            </div>
          </div>
          <div className="flex gap-3 border-t border-line px-4 py-3 sm:px-5">
            <button
              type="button"
              onClick={() => setResetUserTarget(null)}
              className="ui-button flex-1"
            >
              取消
            </button>
            <button
              type="submit"
              className="ui-button ui-button-primary flex-1"
            >
              确认重置
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
