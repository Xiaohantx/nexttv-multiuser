"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { AnimatedDialog } from "@/components/AnimatedDialog";
import { Select } from "@/components/Select";
import { useAuthStore } from "@/store/useAuthStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { flushPendingHistorySync } from "@/store/usePlayHistoryStore";
import { getRoleLabel, isAdminRole } from "@/lib/roles";
import {
  MaterialSymbolsArrowUpwardRounded,
  MaterialSymbolsArrowDownwardRounded,
  MaterialSymbolsEditSquareOutline,
  MaterialSymbolsDeleteOutlineRounded,
  MaterialSymbolsAdd,
  MaterialSymbolsSearchRounded,
  MaterialSymbolsUploadFileOutlineRounded,
  MaterialSymbolsDownload2Outline,
  MaterialSymbolsCloseRounded,
  MaterialSymbolsPerson2OutlineRounded,
} from "@/components/icons";

const fieldClassName =
  "min-h-11 w-full rounded-lg border border-line bg-background-light px-3 py-2 text-base text-ink placeholder:text-muted focus:bg-surface-light focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-surface-light";

const SourceItem = ({
  source,
  type,
  index,
  totalCount,
  toggleSource,
  onEdit,
  onDelete,
  onMoveUp,
  onMoveDown,
}) => {
  const canMoveUp = index > 0;
  const canMoveDown = index < totalCount - 1;
  const sourceType = type === "video" ? "视频源" : "弹幕源";
  const toggleId = `toggle-${type}-${source.id}`;

  return (
    <li className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-4 sm:py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            className="truncate text-sm font-semibold text-ink sm:text-base"
            title={source.name}
          >
            {source.name}
          </span>
          <span
            className={`shrink-0 text-xs ${
              source.enabled ? "text-primary-dark" : "text-muted"
            }`}
          >
            {source.enabled ? "已启用" : "已停用"}
          </span>
        </div>
        <p
          className="truncate font-mono text-xs leading-5 text-muted"
          title={source.url}
        >
          {source.url}
        </p>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 sm:gap-4">
        <label
          htmlFor={toggleId}
          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center"
        >
          <input
            type="checkbox"
            role="switch"
            name={toggleId}
            id={toggleId}
            aria-label={`${sourceType} ${source.name}的启用状态`}
            className="peer sr-only"
            checked={source.enabled}
            onChange={() => toggleSource(source.id, type)}
          />
          <span
            aria-hidden="true"
            className="relative h-6 w-10 rounded-full bg-line peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ink peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface-light"
          >
            <span
              className={`absolute left-1 top-1 size-4 rounded-full bg-surface-light ${
                source.enabled ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </span>
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onMoveUp(source.id)}
            disabled={!canMoveUp}
            className="ui-button ui-icon-button border-0 bg-transparent text-muted enabled:hover:bg-background-light enabled:hover:text-ink"
            aria-label={`上移${sourceType} ${source.name}`}
          >
            <MaterialSymbolsArrowUpwardRounded
              aria-hidden="true"
              className="text-xl"
            />
          </button>
          <button
            type="button"
            onClick={() => onMoveDown(source.id)}
            disabled={!canMoveDown}
            className="ui-button ui-icon-button border-0 bg-transparent text-muted enabled:hover:bg-background-light enabled:hover:text-ink"
            aria-label={`下移${sourceType} ${source.name}`}
          >
            <MaterialSymbolsArrowDownwardRounded
              aria-hidden="true"
              className="text-xl"
            />
          </button>
          <button
            type="button"
            onClick={() => onEdit(source)}
            className="ui-button ui-icon-button border-0 bg-transparent text-muted hover:bg-background-light hover:text-ink"
            aria-label={`编辑${sourceType} ${source.name}`}
          >
            <MaterialSymbolsEditSquareOutline
              aria-hidden="true"
              className="text-xl"
            />
          </button>
          <button
            type="button"
            onClick={() => onDelete(source.id)}
            className="ui-button ui-icon-button border-0 bg-transparent text-muted hover:bg-background-light hover:text-danger"
            aria-label={`删除${sourceType} ${source.name}`}
          >
            <MaterialSymbolsDeleteOutlineRounded
              aria-hidden="true"
              className="text-xl"
            />
          </button>
        </div>
      </div>
    </li>
  );
};

const Modal = ({ isOpen, onClose, title, initialFocusSelector, children }) => {
  const titleId = useId();

  return (
    <AnimatedDialog
      isOpen={isOpen}
      onClose={onClose}
      labelledBy={titleId}
      initialFocusSelector={initialFocusSelector}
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

export default function Settings() {
  const user = useAuthStore((state) => state.user);
  const siteConfig = useAuthStore((state) => state.siteConfig);

  const {
    videoSources,
    danmakuSources,
    blockAdEnabled,
    skipConfig,
    setBlockAdEnabled,
    setSkipConfig,
    toggleSource,
    addSource,
    updateSource,
    removeSource,
    moveSource,
    resetToDefaults,
    exportSettings,
    importSettings,
    doubanProxy,
    doubanImageProxy,
    setDoubanProxy,
    setDoubanImageProxy,
  } = useSettingsStore();

  const allowCustomSources = Boolean(siteConfig?.allowUserCustomSources);
  const [activeSection, setActiveSection] = useState("account");

  // 密码修改状态
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [pwdMsg, setPwdMsg] = useState({ type: "", text: "" });
  const [pwdLoading, setPwdLoading] = useState(false);

  // 跳过片头片尾本地表单
  const [introInput, setIntroInput] = useState(skipConfig?.intro_time ?? 0);
  const [outroInput, setOutroInput] = useState(skipConfig?.outro_time ?? 0);
  const [prefSavedTip, setPrefSavedTip] = useState("");
  const [serverOrigin, setServerOrigin] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);

  // 邮箱绑定状态
  const [bindEmailInput, setBindEmailInput] = useState("");
  const [bindCodeInput, setBindCodeInput] = useState("");
  const [bindSending, setBindSending] = useState(false);
  const [bindCooldown, setBindCooldown] = useState(0);
  const [bindLoading, setBindLoading] = useState(false);
  const [bindMsg, setBindMsg] = useState({ type: "", text: "" });

  useEffect(() => {
    if (typeof window !== "undefined") {
      setServerOrigin(window.location.origin);
    }
  }, []);

  useEffect(() => {
    if (bindCooldown <= 0) return;
    const t = setTimeout(() => setBindCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [bindCooldown]);

  const handleSendBindCode = async () => {
    setBindMsg({ type: "", text: "" });
    if (!bindEmailInput.trim()) {
      setBindMsg({ type: "error", text: "请先输入邮箱地址" });
      return;
    }
    setBindSending(true);
    try {
      const res = await fetch("/api/auth/send-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: bindEmailInput.trim(),
          purpose: "bind_email",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBindMsg({ type: "error", text: data?.error || "验证码发送失败" });
        return;
      }
      setBindCooldown(data?.cooldownSeconds || 60);
      setBindMsg({
        type: "success",
        text: "验证码已发送至邮箱，10 分钟内有效",
      });
    } catch {
      setBindMsg({ type: "error", text: "网络请求失败" });
    } finally {
      setBindSending(false);
    }
  };

  const handleBindEmailSubmit = async (e) => {
    e.preventDefault();
    setBindMsg({ type: "", text: "" });
    setBindLoading(true);
    try {
      const res = await fetch("/api/auth/bind-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: bindEmailInput.trim(),
          code: bindCodeInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBindMsg({ type: "error", text: data?.error || "绑定邮箱失败" });
        return;
      }
      if (data.user) {
        useAuthStore.getState().setUser(data.user);
      }
      setBindEmailInput("");
      setBindCodeInput("");
      setBindCooldown(0);
      setBindMsg({ type: "success", text: "邮箱绑定成功，可用于登录与找回密码" });
    } catch {
      setBindMsg({ type: "error", text: "网络请求失败" });
    } finally {
      setBindLoading(false);
    }
  };

  const handleCopyServerUrl = async () => {
    if (!serverOrigin) return;
    try {
      await navigator.clipboard.writeText(serverOrigin);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  // State for modals and forms
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [showDanmakuModal, setShowDanmakuModal] = useState(false);
  const [editingSource, setEditingSource] = useState(null);
  const [searchVideo, setSearchVideo] = useState("");
  const [searchDanmaku, setSearchDanmaku] = useState("");

  const [videoForm, setVideoForm] = useState({
    name: "",
    key: "",
    url: "",
    description: "",
  });

  const [danmakuForm, setDanmakuForm] = useState({
    name: "",
    url: "",
  });

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPwdMsg({ type: "", text: "" });
    if (newPassword !== confirmNewPassword) {
      setPwdMsg({ type: "error", text: "两次输入的新密码不一致" });
      return;
    }
    setPwdLoading(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPwdMsg({ type: "error", text: data?.error || "修改密码失败" });
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setPwdMsg({ type: "success", text: "密码已更新" });
    } catch {
      setPwdMsg({ type: "error", text: "网络请求失败" });
    } finally {
      setPwdLoading(false);
    }
  };

  const handleLogout = async () => {
    flushPendingHistorySync();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    useAuthStore.getState().clearAuth();
    window.location.href = "/login";
  };

  const handleSaveSkip = (e) => {
    e.preventDefault();
    setSkipConfig({
      enable: Boolean(skipConfig?.enable),
      intro_time: Math.max(0, Number(introInput) || 0),
      outro_time: Math.max(0, Number(outroInput) || 0),
    });
    setPrefSavedTip("已同步到账户");
    setTimeout(() => setPrefSavedTip(""), 2000);
  };

  const openVideoModal = (source = null) => {
    if (source) {
      setEditingSource(source);
      setVideoForm({
        name: source.name || "",
        key: source.key || "",
        url: source.url || "",
        description: source.description || "",
      });
    } else {
      setEditingSource(null);
      setVideoForm({ name: "", key: "", url: "", description: "" });
    }
    setShowVideoModal(true);
  };

  const openDanmakuModal = (source = null) => {
    if (!source && danmakuSources.length >= 1) {
      alert("目前仅支持添加一个弹幕源，如需更换请先删除现有弹幕源");
      return;
    }
    if (source) {
      setEditingSource(source);
      setDanmakuForm({
        name: source.name || "",
        url: source.url || "",
      });
    } else {
      setEditingSource(null);
      setDanmakuForm({ name: "", url: "" });
    }
    setShowDanmakuModal(true);
  };

  const handleVideoSubmit = (e) => {
    e.preventDefault();
    if (editingSource) {
      updateSource(editingSource.id, videoForm, "video");
    } else {
      addSource(videoForm, "video");
    }
    setShowVideoModal(false);
    setVideoForm({ name: "", key: "", url: "", description: "" });
    setEditingSource(null);
  };

  const handleDanmakuSubmit = (e) => {
    e.preventDefault();
    if (editingSource) {
      updateSource(editingSource.id, danmakuForm, "danmaku");
    } else {
      addSource(danmakuForm, "danmaku");
    }
    setShowDanmakuModal(false);
    setDanmakuForm({ name: "", url: "" });
    setEditingSource(null);
  };

  const handleDelete = (id, type) => {
    if (window.confirm("确定要删除这个源吗？")) {
      removeSource(id, type);
    }
  };

  const handleReset = (type) => {
    const sourceType = type === "video" ? "视频源" : "弹幕源";
    if (
      window.confirm(
        `恢复默认${sourceType}会替换当前${sourceType}列表，确定继续吗？`,
      )
    ) {
      resetToDefaults(type);
    }
  };

  const handleExport = () => {
    const data = exportSettings();
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `NextTV-settings-${new Date().toISOString().split("T")[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImport = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json";
    input.onchange = (e) => {
      const file = e.target.files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          try {
            const data = JSON.parse(event.target.result);
            importSettings(data);
            alert("配置导入成功！");
          } catch {
            alert("导入失败，请检查文件格式");
          }
        };
        reader.readAsText(file);
      }
    };
    input.click();
  };

  const filteredVideoSources = videoSources.filter(
    (source) =>
      source.name.toLowerCase().includes(searchVideo.toLowerCase()) ||
      source.url.toLowerCase().includes(searchVideo.toLowerCase()),
  );

  const filteredDanmakuSources = danmakuSources.filter(
    (source) =>
      source.name.toLowerCase().includes(searchDanmaku.toLowerCase()) ||
      source.url.toLowerCase().includes(searchDanmaku.toLowerCase()),
  );

  const enabledVideoCount = videoSources.filter((source) => source.enabled).length;
  const enabledDanmakuCount = danmakuSources.filter(
    (source) => source.enabled,
  ).length;

  const doubanProxyOptions = [
    {
      value: "https://movie.douban.com",
      label: "直连",
      description: "movie.douban.com",
    },
    {
      value: "https://movie.douban.cmliussss.net",
      label: "腾讯云 CDN",
      description: "cmliussss.net",
    },
    {
      value: "https://movie.douban.cmliussss.com",
      label: "阿里云 CDN",
      description: "cmliussss.com",
    },
  ];

  const doubanImageProxyOptions = [
    {
      value: "server",
      label: "服务器转发",
      description: "通过本站转发图片",
    },
    {
      value: "img.doubanio.cmliussss.net",
      label: "腾讯云 CDN",
      description: "cmliussss.net",
    },
    {
      value: "img.doubanio.cmliussss.com",
      label: "阿里云 CDN",
      description: "cmliussss.com",
    },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl py-4 text-ink sm:py-6">
      <header className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="font-display text-2xl font-semibold leading-tight">
            个人设置
          </h1>
          <p
            className="text-xs leading-5 text-muted"
            aria-live="polite"
            aria-atomic="true"
          >
            已启用：视频 {enabledVideoCount} · 弹幕 {enabledDanmakuCount}
          </p>
        </div>
        {isAdminRole(user?.role) && (
          <Link href="/admin" className="ui-button ui-button-primary">
            前往管理后台
          </Link>
        )}
      </header>

      <div className="grid gap-4 md:grid-cols-[168px_minmax(0,1fr)] md:gap-8">
        <aside className="md:sticky md:top-24 md:self-start">
          <nav
            aria-label="设置分区"
            className="grid grid-cols-3 gap-1 sm:grid-cols-5 md:flex md:flex-col md:gap-2"
          >
            {[
              { id: "account", label: "账户与偏好", shortLabel: "账户" },
              { id: "video", label: "视频源", shortLabel: "视频源" },
              { id: "douban", label: "豆瓣配置", shortLabel: "豆瓣" },
              { id: "danmaku", label: "弹幕源", shortLabel: "弹幕源" },
              ...(allowCustomSources
                ? [{ id: "data", label: "数据管理", shortLabel: "数据" }]
                : []),
            ].map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => setActiveSection(section.id)}
                aria-label={section.label}
                aria-pressed={activeSection === section.id}
                aria-controls={`settings-${section.id}`}
                className="filter-chip min-w-0 justify-center px-1.5 md:justify-start md:px-3"
              >
                <span className="md:hidden">{section.shortLabel}</span>
                <span className="hidden md:inline">{section.label}</span>
              </button>
            ))}
          </nav>
          <p className="mt-4 hidden text-xs leading-5 text-muted md:block">
            观看进度、收藏与偏好已云端同步到当前账户。
          </p>
        </aside>

        <div className="min-w-0 space-y-6">
          <section
            id="settings-account"
            hidden={activeSection !== "account"}
            aria-labelledby="settings-account-heading"
            className="space-y-6"
          >
            <div className="rounded-xl bg-surface-light p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex size-11 items-center justify-center rounded-full bg-primary-soft text-primary-dark">
                    <MaterialSymbolsPerson2OutlineRounded className="text-2xl" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2
                        id="settings-account-heading"
                        className="text-lg font-semibold"
                      >
                        {user?.username || "加载中…"}
                      </h2>
                      {user && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            user.role === "owner"
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : isAdminRole(user.role)
                                ? "bg-primary-soft text-primary-dark"
                                : "bg-surface-active text-muted"
                          }`}
                        >
                          {getRoleLabel(user.role)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted">
                      观看记录与收藏将自动保存到你的个人账户
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="ui-button text-danger hover:border-danger/40"
                >
                  退出登录
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-surface-light p-4 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold">个人播放器偏好</h3>
                  <p className="mt-1 text-xs text-muted">
                    保存后跨设备自动生效
                  </p>
                </div>
                {prefSavedTip && (
                  <span className="text-xs font-medium text-primary-dark">
                    {prefSavedTip}
                  </span>
                )}
              </div>
              <div className="mt-4 space-y-5">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <span className="text-sm font-medium">
                      开启去广告过滤
                    </span>
                    <p className="text-xs text-muted">
                      自动过滤 M3U8 中的 #EXT-X-DISCONTINUITY 广告切片
                    </p>
                  </div>
                  <label className="inline-flex size-11 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      role="switch"
                      className="peer sr-only"
                      checked={Boolean(blockAdEnabled)}
                      onChange={(e) => setBlockAdEnabled(e.target.checked)}
                    />
                    <span
                      aria-hidden="true"
                      className="relative h-6 w-10 rounded-full bg-line peer-checked:bg-primary"
                    >
                      <span
                        className={`absolute left-1 top-1 size-4 rounded-full bg-surface-light transition-transform ${
                          blockAdEnabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </span>
                  </label>
                </div>

                <form
                  onSubmit={handleSaveSkip}
                  className="space-y-4 border-t border-line pt-4"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <span className="text-sm font-medium">
                        自动跳过片头片尾
                      </span>
                      <p className="text-xs text-muted">
                        剧集播放时自动跳过设定的片头/片尾秒数
                      </p>
                    </div>
                    <label className="inline-flex size-11 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        role="switch"
                        className="peer sr-only"
                        checked={Boolean(skipConfig?.enable)}
                        onChange={(e) =>
                          setSkipConfig({
                            ...skipConfig,
                            enable: e.target.checked,
                          })
                        }
                      />
                      <span
                        aria-hidden="true"
                        className="relative h-6 w-10 rounded-full bg-line peer-checked:bg-primary"
                      >
                        <span
                          className={`absolute left-1 top-1 size-4 rounded-full bg-surface-light transition-transform ${
                            skipConfig?.enable
                              ? "translate-x-4"
                              : "translate-x-0"
                          }`}
                        />
                      </span>
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted">
                        跳过片头（秒）
                      </label>
                      <input
                        type="number"
                        min={0}
                        className={fieldClassName}
                        value={introInput}
                        onChange={(e) => setIntroInput(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted">
                        跳过片尾（秒）
                      </label>
                      <input
                        type="number"
                        min={0}
                        className={fieldClassName}
                        value={outroInput}
                        onChange={(e) => setOutroInput(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="ui-button ui-button-primary"
                    >
                      保存跳过时间
                    </button>
                  </div>
                </form>
              </div>
            </div>

            <form
              onSubmit={handlePasswordSubmit}
              className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-4"
            >
              <div>
                <h3 className="text-base font-semibold">修改登录密码</h3>
                <p className="mt-1 text-xs text-muted">
                  修改后其他设备的旧登录态将自动失效
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">
                    当前密码
                  </label>
                  <input
                    type="password"
                    required
                    className={fieldClassName}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">
                    新密码（至少 4 位）
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    className={fieldClassName}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted">
                    确认新密码
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    className={fieldClassName}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                </div>
              </div>
              {pwdMsg.text && (
                <p
                  className={`text-xs font-medium ${
                    pwdMsg.type === "error" ? "text-danger" : "text-primary-dark"
                  }`}
                >
                  {pwdMsg.text}
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={pwdLoading}
                  className="ui-button ui-button-primary"
                >
                  {pwdLoading ? "更新中…" : "更新密码"}
                </button>
              </div>
            </form>

            <form
              onSubmit={handleBindEmailSubmit}
              className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold">邮箱绑定与找回密码</h3>
                  <p className="mt-1 text-xs text-muted">
                    绑定邮箱后可用于「用户名或邮箱」登录及自助重置密码
                  </p>
                </div>
                {user?.email ? (
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    已绑定：{user.email}
                  </span>
                ) : (
                  <span className="rounded-full bg-surface-active px-2.5 py-0.5 text-xs text-muted">
                    未绑定邮箱
                  </span>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <input
                  type="email"
                  required
                  className={fieldClassName}
                  placeholder={user?.email ? "输入新邮箱地址进行更换" : "输入要绑定的邮箱地址"}
                  value={bindEmailInput}
                  onChange={(e) => setBindEmailInput(e.target.value)}
                  disabled={bindLoading}
                />
                <button
                  type="button"
                  onClick={handleSendBindCode}
                  disabled={bindSending || bindCooldown > 0 || bindLoading}
                  className="ui-button shrink-0"
                >
                  {bindSending
                    ? "发送中…"
                    : bindCooldown > 0
                      ? `${bindCooldown}s 后重试`
                      : "发送验证码"}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  className={`${fieldClassName} sm:max-w-[200px] tracking-widest`}
                  placeholder="6 位数字验证码"
                  value={bindCodeInput}
                  onChange={(e) => setBindCodeInput(e.target.value)}
                  disabled={bindLoading}
                />
                <button
                  type="submit"
                  disabled={bindLoading}
                  className="ui-button ui-button-primary ml-auto"
                >
                  {bindLoading ? "验证中…" : user?.email ? "更换绑定邮箱" : "确认绑定"}
                </button>
              </div>

              {bindMsg.text && (
                <p
                  className={`text-xs font-medium ${
                    bindMsg.type === "error" ? "text-danger" : "text-primary-dark"
                  }`}
                >
                  {bindMsg.text}
                </p>
              )}
            </form>

            <div className="rounded-xl bg-surface-light p-4 sm:p-6 space-y-3">
              <div>
                <h3 className="text-base font-semibold">Selene 客户端接入</h3>
                <p className="mt-1 text-xs text-muted">
                  支持使用 Selene 原生客户端（iOS / Android / macOS / Windows）通过「服务器模式」登录当前账户，多端自动同步播放进度、收藏与搜索历史。
                </p>
              </div>
              <div className="grid gap-3 rounded-lg border border-line bg-background-light p-3.5 text-xs sm:grid-cols-2">
                <div className="space-y-1">
                  <div className="text-muted">服务器地址</div>
                  <div className="flex items-center gap-2">
                    <code className="truncate font-mono text-ink">
                      {serverOrigin || "当前访问域名"}
                    </code>
                    {serverOrigin && (
                      <button
                        type="button"
                        onClick={handleCopyServerUrl}
                        className="ui-button shrink-0 px-2 py-0.5 text-xs"
                      >
                        {copiedUrl ? "已复制" : "复制"}
                      </button>
                    )}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-muted">登录用户名与角色</div>
                  <div className="font-mono text-ink">
                    {user?.username || "-"} · {getRoleLabel(user?.role)}
                  </div>
                </div>
              </div>
              <p className="text-xs text-muted leading-5">
                在 Selene 登录页填入上方服务器地址、你的用户名及当前密码即可接入，站点视频源由管理员后台统一下发。
              </p>
            </div>
          </section>

          <section
            id="settings-video"
            hidden={activeSection !== "video"}
            aria-labelledby="settings-video-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="settings-video-heading" className="text-lg font-semibold">
                  视频源
                </h2>
                <p className="mt-1 text-xs text-muted">
                  {allowCustomSources
                    ? "调整个人视频源顺序与启用状态。"
                    : "当前站点由管理员统一维护全站视频源（只读展示）。"}
                </p>
              </div>
              {allowCustomSources ? (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleReset("video")}
                    className="ui-button"
                    aria-label="恢复默认视频源"
                  >
                    恢复默认
                  </button>
                  <button
                    type="button"
                    onClick={() => openVideoModal()}
                    className="ui-button ui-button-primary"
                    aria-label="添加视频源"
                  >
                    <MaterialSymbolsAdd aria-hidden="true" className="text-lg" />
                    添加源
                  </button>
                </div>
              ) : (
                isAdminRole(user?.role) && (
                  <Link href="/admin" className="ui-button ui-button-primary">
                    在管理后台编辑
                  </Link>
                )
              )}
            </div>

            {allowCustomSources ? (
              <>
                <div className="relative mb-2 mt-3">
                  <label htmlFor="settings-video-search" className="sr-only">
                    按名称或 URL 搜索视频源
                  </label>
                  <MaterialSymbolsSearchRounded
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    id="settings-video-search"
                    name="video-source-search"
                    className={`${fieldClassName} pl-10`}
                    placeholder="搜索名称或 URL"
                    type="search"
                    value={searchVideo}
                    onChange={(e) => setSearchVideo(e.target.value)}
                  />
                </div>
                {filteredVideoSources.length > 0 ? (
                  <ul
                    className="rounded-xl bg-surface-light"
                    aria-label="视频源列表"
                  >
                    {filteredVideoSources.map((source) => (
                      <SourceItem
                        key={source.id}
                        source={source}
                        type="video"
                        index={videoSources.indexOf(source)}
                        totalCount={videoSources.length}
                        toggleSource={toggleSource}
                        onEdit={openVideoModal}
                        onDelete={(id) => handleDelete(id, "video")}
                        onMoveUp={(id) => moveSource(id, "up", "video")}
                        onMoveDown={(id) => moveSource(id, "down", "video")}
                      />
                    ))}
                  </ul>
                ) : (
                  <div className="rounded-xl bg-surface-light px-4 py-8 text-center">
                    <p className="text-sm font-medium" role="status">
                      {searchVideo ? "没有匹配的视频源" : "还没有视频源"}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <ul className="mt-3 divide-y divide-line rounded-xl bg-surface-light">
                {videoSources.map((source) => (
                  <li
                    key={source.id}
                    className="flex items-center justify-between gap-4 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink">
                        {source.name}
                      </div>
                      <div className="truncate font-mono text-xs text-muted">
                        {source.url}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-xs ${
                        source.enabled ? "text-primary-dark" : "text-muted"
                      }`}
                    >
                      {source.enabled ? "已启用" : "已停用"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            id="settings-douban"
            hidden={activeSection !== "douban"}
            aria-labelledby="settings-douban-heading"
          >
            <h2 id="settings-douban-heading" className="text-lg font-semibold">
              豆瓣配置
            </h2>
            <p className="mt-1 text-sm text-muted">
              {allowCustomSources
                ? "选择豆瓣内容与海报的访问方式。"
                : "当前由管理员统一配置豆瓣代理。"}
            </p>
            <div className="mt-4 space-y-6 rounded-xl bg-surface-light p-4 sm:p-6">
              {allowCustomSources ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 sm:items-center">
                    <div>
                      <label
                        htmlFor="settings-douban-proxy"
                        className="text-sm font-medium"
                      >
                        豆瓣 API 代理
                      </label>
                      <p className="mt-1 text-xs leading-5 text-muted">
                        用于获取豆瓣推荐和影片资料。
                      </p>
                    </div>
                    <Select
                      id="settings-douban-proxy"
                      name="douban-proxy"
                      value={doubanProxy}
                      options={doubanProxyOptions}
                      onChange={setDoubanProxy}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 sm:items-center">
                    <div>
                      <label
                        htmlFor="settings-douban-image-proxy"
                        className="text-sm font-medium"
                      >
                        豆瓣图片代理
                      </label>
                      <p className="mt-1 text-xs leading-5 text-muted">
                        用于加载豆瓣海报与图片。
                      </p>
                    </div>
                    <Select
                      id="settings-douban-image-proxy"
                      name="douban-image-proxy"
                      value={doubanImageProxy}
                      options={doubanImageProxyOptions}
                      onChange={setDoubanImageProxy}
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between gap-4">
                    <span className="text-muted">豆瓣 API 代理</span>
                    <span className="font-mono text-ink">{doubanProxy}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-muted">豆瓣图片代理</span>
                    <span className="font-mono text-ink">{doubanImageProxy}</span>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section
            id="settings-danmaku"
            hidden={activeSection !== "danmaku"}
            aria-labelledby="settings-danmaku-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2
                  id="settings-danmaku-heading"
                  className="text-lg font-semibold"
                >
                  弹幕源
                </h2>
                <p className="mt-1 text-xs text-muted">
                  {allowCustomSources
                    ? "最多 1 个弹幕源，更换前请先删除已有源。"
                    : "当前由管理员统一维护全站弹幕源。"}
                </p>
              </div>
              {allowCustomSources && (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleReset("danmaku")}
                    className="ui-button"
                    aria-label="恢复默认弹幕源"
                  >
                    恢复默认
                  </button>
                  <button
                    type="button"
                    onClick={() => openDanmakuModal()}
                    disabled={danmakuSources.length >= 1}
                    aria-label="添加弹幕源"
                    className="ui-button ui-button-primary"
                  >
                    <MaterialSymbolsAdd aria-hidden="true" className="text-lg" />
                    添加源
                  </button>
                </div>
              )}
            </div>
            {allowCustomSources ? (
              <>
                <div className="relative mb-2 mt-3">
                  <MaterialSymbolsSearchRounded
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    id="settings-danmaku-search"
                    className={`${fieldClassName} pl-10`}
                    placeholder="搜索名称或 URL"
                    type="search"
                    value={searchDanmaku}
                    onChange={(e) => setSearchDanmaku(e.target.value)}
                  />
                </div>
                {filteredDanmakuSources.length > 0 ? (
                  <ul className="rounded-xl bg-surface-light">
                    {filteredDanmakuSources.map((source) => (
                      <SourceItem
                        key={source.id}
                        source={source}
                        type="danmaku"
                        index={danmakuSources.indexOf(source)}
                        totalCount={danmakuSources.length}
                        toggleSource={toggleSource}
                        onEdit={openDanmakuModal}
                        onDelete={(id) => handleDelete(id, "danmaku")}
                        onMoveUp={(id) => moveSource(id, "up", "danmaku")}
                        onMoveDown={(id) => moveSource(id, "down", "danmaku")}
                      />
                    ))}
                  </ul>
                ) : (
                  <div className="rounded-xl bg-surface-light px-4 py-8 text-center">
                    <p className="text-sm font-medium">还没有弹幕源</p>
                  </div>
                )}
              </>
            ) : danmakuSources.length > 0 ? (
              <ul className="mt-3 divide-y divide-line rounded-xl bg-surface-light">
                {danmakuSources.map((source) => (
                  <li
                    key={source.id}
                    className="flex items-center justify-between gap-4 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink">
                        {source.name}
                      </div>
                      <div className="truncate font-mono text-xs text-muted">
                        {source.url}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-xs ${
                        source.enabled ? "text-primary-dark" : "text-muted"
                      }`}
                    >
                      {source.enabled ? "已启用" : "已停用"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-3 rounded-xl bg-surface-light px-4 py-6 text-center text-sm text-muted">
                管理员尚未配置弹幕源
              </div>
            )}
          </section>

          {allowCustomSources && (
            <section
              id="settings-data"
              hidden={activeSection !== "data"}
              aria-labelledby="settings-data-heading"
            >
              <h2 id="settings-data-heading" className="text-lg font-semibold">
                数据管理
              </h2>
              <p className="mt-1 text-sm text-muted">
                在浏览器之间迁移视频源与弹幕源。
              </p>
              <div className="mt-4 space-y-6 rounded-xl bg-surface-light p-4 sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold">导出源配置</h3>
                    <p className="mt-1 text-sm leading-6 text-muted">
                      下载视频源、弹幕源和导出日期，保存为 JSON 文件。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExport}
                    className="ui-button shrink-0"
                  >
                    <MaterialSymbolsDownload2Outline
                      aria-hidden="true"
                      className="text-xl"
                    />
                    导出 JSON
                  </button>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold">导入源配置</h3>
                    <p className="mt-1 text-sm leading-6 text-muted">
                      用 JSON 文件替换当前两类源列表，不会合并。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleImport}
                    className="ui-button shrink-0"
                  >
                    <MaterialSymbolsUploadFileOutlineRounded
                      aria-hidden="true"
                      className="text-xl"
                    />
                    导入 JSON
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Video Source Modal */}
      <Modal
        isOpen={showVideoModal}
        onClose={() => setShowVideoModal(false)}
        title={editingSource ? "编辑视频源" : "添加视频源"}
        initialFocusSelector="#settings-video-name"
      >
        <form
          onSubmit={handleVideoSubmit}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="custom-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            <div>
              <label
                htmlFor="settings-video-name"
                className="mb-1 block text-sm font-medium"
              >
                名称 *
              </label>
              <input
                id="settings-video-name"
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
              <label
                htmlFor="settings-video-key"
                className="mb-1 block text-sm font-medium"
              >
                标识 Key *
              </label>
              <input
                id="settings-video-key"
                type="text"
                required
                autoCapitalize="none"
                spellCheck={false}
                className={fieldClassName}
                value={videoForm.key}
                onChange={(e) =>
                  setVideoForm({ ...videoForm, key: e.target.value })
                }
              />
            </div>
            <div>
              <label
                htmlFor="settings-video-url"
                className="mb-1 block text-sm font-medium"
              >
                接口 URL *
              </label>
              <input
                id="settings-video-url"
                type="url"
                required
                autoCapitalize="none"
                spellCheck={false}
                className={fieldClassName}
                value={videoForm.url}
                onChange={(e) =>
                  setVideoForm({ ...videoForm, url: e.target.value })
                }
              />
            </div>
            <div>
              <label
                htmlFor="settings-video-description"
                className="mb-1 block text-sm font-medium"
              >
                描述
              </label>
              <textarea
                id="settings-video-description"
                className={`${fieldClassName} resize-none`}
                rows={3}
                value={videoForm.description}
                onChange={(e) =>
                  setVideoForm({ ...videoForm, description: e.target.value })
                }
              />
            </div>
          </div>
          <div className="flex shrink-0 gap-3 border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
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
              {editingSource ? "保存" : "添加"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Danmaku Source Modal */}
      <Modal
        isOpen={showDanmakuModal}
        onClose={() => setShowDanmakuModal(false)}
        title={editingSource ? "编辑弹幕源" : "添加弹幕源"}
        initialFocusSelector="#settings-danmaku-name"
      >
        <form
          onSubmit={handleDanmakuSubmit}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="custom-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            <div>
              <label
                htmlFor="settings-danmaku-name"
                className="mb-1 block text-sm font-medium"
              >
                名称 *
              </label>
              <input
                id="settings-danmaku-name"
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
              <label
                htmlFor="settings-danmaku-url"
                className="mb-1 block text-sm font-medium"
              >
                接口 URL *
              </label>
              <input
                id="settings-danmaku-url"
                type="url"
                required
                autoCapitalize="none"
                spellCheck={false}
                className={fieldClassName}
                value={danmakuForm.url}
                onChange={(e) =>
                  setDanmakuForm({ ...danmakuForm, url: e.target.value })
                }
              />
            </div>
          </div>
          <div className="flex shrink-0 gap-3 border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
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
              {editingSource ? "保存" : "添加"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
