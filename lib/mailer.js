import nodemailer from "nodemailer";

function parseSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim() || "";
  const port = Number(process.env.SMTP_PORT || 465) || 465;
  const secureEnv = process.env.SMTP_SECURE?.trim()?.toLowerCase();
  const secure =
    secureEnv !== undefined && secureEnv !== ""
      ? secureEnv === "true" || secureEnv === "1"
      : port === 465;
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASS || "";
  const from = process.env.SMTP_FROM?.trim() || user;
  return { host, port, secure, user, pass, from };
}

export function isSmtpConfigured() {
  const cfg = parseSmtpConfig();
  return Boolean(cfg.host && cfg.user && cfg.pass);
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
  const cfg = parseSmtpConfig();
  return {
    configured: Boolean(cfg.host && cfg.user && cfg.pass),
    host: cfg.host || null,
    port: cfg.port,
    secure: cfg.secure,
    userMasked: maskEmail(cfg.user),
    from: cfg.from || null,
  };
}

function createTransporter() {
  const cfg = parseSmtpConfig();
  if (!cfg.host || !cfg.user || !cfg.pass) {
    throw new Error("站点尚未配置 SMTP 邮件服务");
  }
  return {
    cfg,
    transporter: nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      // 非 SSL 端口（如 25/587）必须升级为 STARTTLS，绝不明文传输账号密码
      requireTLS: !cfg.secure,
      auth: {
        user: cfg.user,
        pass: cfg.pass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    }),
  };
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
  const { cfg, transporter } = createTransporter();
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

  await transporter.sendMail({
    from: `"${safeSiteName}" <${cfg.from}>`,
    to,
    subject,
    text,
    html,
  });
}

export async function sendTestEmail({ to, siteName = "NextTV" }) {
  const { cfg, transporter } = createTransporter();
  const safeSiteName = String(siteName || "NextTV").trim() || "NextTV";
  await transporter.sendMail({
    from: `"${safeSiteName}" <${cfg.from}>`,
    to,
    subject: `[${safeSiteName}] SMTP 邮件服务测试成功`,
    text: `这是一封来自【${safeSiteName}】管理后台的测试邮件。收到此邮件说明你的 SMTP 发信配置（${cfg.host}:${cfg.port}）已正常工作。`,
    html: `<p>这是一封来自 <strong>${safeSiteName}</strong> 管理后台的测试邮件。</p><p>收到此邮件说明你的 SMTP 发信配置（<code>${cfg.host}:${cfg.port}</code>）已正常工作。</p>`,
  });
}
