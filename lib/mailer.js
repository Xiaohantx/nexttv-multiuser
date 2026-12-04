import nodemailer from "nodemailer";

function parseMailConfig() {
  const resendApiKey = process.env.RESEND_API_KEY?.trim() || "";
  const host = process.env.SMTP_HOST?.trim() || "";
  const port = Number(process.env.SMTP_PORT || 465) || 465;
  const secureEnv = process.env.SMTP_SECURE?.trim()?.toLowerCase();
  const secure =
    secureEnv !== undefined && secureEnv !== ""
      ? secureEnv === "true" || secureEnv === "1"
      : port === 465;
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASS || "";
  const from =
    process.env.MAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    user ||
    (resendApiKey ? "onboarding@resend.dev" : "");
  return { resendApiKey, host, port, secure, user, pass, from };
}

export function isSmtpConfigured() {
  const cfg = parseMailConfig();
  return Boolean(cfg.resendApiKey || (cfg.host && cfg.user && cfg.pass));
}

function maskEmail(email) {
  if (!email || !email.includes("@")) return "";
  const [local, domain] = email.split("@");
  if (local.length <= 2) {
    return `${local.slice(0, 1)}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

export function getSmtpPublicStatus() {
  const cfg = parseMailConfig();
  if (cfg.resendApiKey) {
    return {
      configured: true,
      provider: "resend",
      host: "api.resend.com",
      port: 443,
      secure: true,
      userMasked: "Resend API",
      from: cfg.from || null,
    };
  }
  return {
    configured: Boolean(cfg.host && cfg.user && cfg.pass),
    provider: "smtp",
    host: cfg.host || null,
    port: cfg.port,
    secure: cfg.secure,
    userMasked: maskEmail(cfg.user),
    from: cfg.from || null,
  };
}

function formatMailError(error, cfg) {
  const msg = String(error?.message || error || "");
  if (error?.code === "ETIMEDOUT" || /timeout/i.test(msg)) {
    return new Error(
      `连接邮件服务器 ${cfg.host}:${cfg.port}（${cfg.secure ? "SSL" : "STARTTLS"}）超时。当前云平台可能拦截了出站 SMTP 端口（25/465/587），或目标邮局限制了海外服务器连接；可改用支持 HTTPS 443 的邮件 API（设置环境变量 RESEND_API_KEY）。`,
    );
  }
  return error instanceof Error ? error : new Error(msg || "邮件发送失败");
}

function createTransporter(cfg) {
  if (!cfg.host || !cfg.user || !cfg.pass) {
    throw new Error("站点尚未配置 SMTP 邮件服务");
  }
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    // 非 SSL 端口（如 25/587）必须升级为 STARTTLS，绝不明文传输账号密码
    requireTLS: !cfg.secure,
    family: 4,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    tls: {
      servername: cfg.host,
      minVersion: "TLSv1.2",
    },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 15000,
  });
}

async function sendViaResend(cfg, { to, subject, text, html, siteName }) {
  const fromHeader = cfg.from.includes("<")
    ? cfg.from
    : `${siteName} <${cfg.from}>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromHeader,
      to: Array.isArray(to) ? to : [to],
      subject,
      text,
      html,
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    let errDetail = "";
    try {
      const payload = await res.json();
      errDetail = payload?.message || payload?.error || "";
    } catch {
      // ignore non-json error response
    }
    throw new Error(errDetail || `Resend API 返回错误（HTTP ${res.status}）`);
  }
}

async function deliverMail({ to, subject, text, html, siteName }) {
  const cfg = parseMailConfig();
  if (cfg.resendApiKey) {
    await sendViaResend(cfg, { to, subject, text, html, siteName });
    return cfg;
  }
  const transporter = createTransporter(cfg);
  try {
    await transporter.sendMail({
      from: `"${siteName}" <${cfg.from}>`,
      to,
      subject,
      text,
      html,
    });
    return cfg;
  } catch (error) {
    throw formatMailError(error, cfg);
  }
}

const PURPOSE_LABELS = {
  register: "注册账号",
  reset_password: "重置密码",
  bind_email: "绑定邮箱",
};

export async function sendVerificationCodeEmail({
  to,
  code,
  purpose,
  siteName = "NextTV",
}) {
  const label = PURPOSE_LABELS[purpose] || "身份验证";
  const safeSiteName = String(siteName || "NextTV").trim() || "NextTV";
  const subject = `[${safeSiteName}] ${label}验证码：${code}`;
  const text = `你正在进行【${safeSiteName}】${label}操作。\n\n你的验证码是：${code}\n\n验证码 10 分钟内有效，请勿泄露给他人。如非本人操作，请忽略此邮件。`;
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', 'Microsoft YaHei', sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #f8f8f6; border-radius: 12px;">
      <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 28px;">
        <h2 style="margin: 0 0 12px; font-size: 18px; color: #111827;">${safeSiteName} · ${label}</h2>
        <p style="margin: 0 0 18px; font-size: 14px; color: #4b5563; line-height: 1.6;">
          你好！你正在进行 <strong>${label}</strong> 操作，请使用下方 6 位数字验证码完成验证：
        </p>
        <div style="margin: 20px 0; padding: 14px 18px; background: #fef9c3; border: 1px solid #fde047; border-radius: 8px; text-align: center; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #111827;">
          ${code}
        </div>
        <p style="margin: 16px 0 0; font-size: 12px; color: #6b7280; line-height: 1.6;">
          验证码有效期为 <strong>10 分钟</strong>，仅限本人本次使用。如果这不是你的操作，请直接忽略这封邮件。
        </p>
      </div>
    </div>
  `.trim();

  await deliverMail({ to, subject, text, html, siteName: safeSiteName });
}

export async function sendTestEmail({ to, siteName = "NextTV" }) {
  const cfg = parseMailConfig();
  const safeSiteName = String(siteName || "NextTV").trim() || "NextTV";
  const endpointDesc = cfg.resendApiKey
    ? "Resend HTTPS API"
    : `${cfg.host}:${cfg.port} (${cfg.secure ? "SSL" : "STARTTLS"})`;
  await deliverMail({
    to,
    subject: `[${safeSiteName}] 邮件服务测试成功`,
    text: `这是一封来自【${safeSiteName}】管理后台的测试邮件。收到此邮件说明你的发信配置（${endpointDesc}）已正常工作。`,
    html: `<p>这是一封来自 <strong>${safeSiteName}</strong> 管理后台的测试邮件。</p><p>收到此邮件说明你的发信配置（<code>${endpointDesc}</code>）已正常工作。</p>`,
    siteName: safeSiteName,
  });
}
