import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Database } from "bun:sqlite";
import { DEFAULT_DANMAKU_SOURCES, DEFAULT_VIDEO_SOURCES } from "@/lib/constants";
import { isAdminRole } from "@/lib/roles";

const MAX_PLAY_HISTORY = 50;
const MAX_SEARCH_HISTORY = 20;
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_CODE_COOLDOWN_MS = 60 * 1000;
const EMAIL_CODE_MAX_PER_HOUR = 10;
const EMAIL_CODE_MAX_ATTEMPTS = 5;

const DEFAULT_DOUBAN_PROXY = "https://movie.douban.cmliussss.com";
const DEFAULT_DOUBAN_IMAGE_PROXY = "img.doubanio.cmliussss.com";

export function hashPasswordSync(plain) {
  return Bun.password.hashSync(String(plain), {
    algorithm: "bcrypt",
    cost: 10,
  });
}

export async function hashPassword(plain) {
  return await Bun.password.hash(String(plain), {
    algorithm: "bcrypt",
    cost: 10,
  });
}

export async function verifyPassword(plain, hash) {
  if (!plain || !hash) return false;
  try {
    return await Bun.password.verify(String(plain), String(hash));
  } catch {
    return false;
  }
}

export function getDefaultSiteConfig() {
  const siteName = process.env.SITE_NAME?.trim() || "NextTV - 影视无限";
  return {
    siteName,
    siteTitle: process.env.SITE_TITLE?.trim() || siteName,
    siteSubtitle: process.env.SITE_SUBTITLE?.trim() || "让观影回归简单",
    announcement: process.env.SITE_ANNOUNCEMENT?.trim() || "",
    allowRegistration: false,
    requireEmailVerification: true,
    allowUserCustomSources: false,
    videoSources: Array.isArray(DEFAULT_VIDEO_SOURCES)
      ? DEFAULT_VIDEO_SOURCES
      : [],
    danmakuSources: Array.isArray(DEFAULT_DANMAKU_SOURCES)
      ? DEFAULT_DANMAKU_SOURCES
      : [],
    doubanProxy: DEFAULT_DOUBAN_PROXY,
    doubanImageProxy: DEFAULT_DOUBAN_IMAGE_PROXY,
  };
}

function getDbFilePath() {
  const dataDir = process.env.DATA_DIR?.trim() || "/app/data";
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, "nexttv.db");
}

function initSchemaAndSeed(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA journal_size_limit = 4194304;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -1024;
    PRAGMA temp_store = FILE;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      disabled INTEGER NOT NULL DEFAULT 0,
      token_version INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_config (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_play_history (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      video_id TEXT NOT NULL,
      source_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      poster TEXT NOT NULL DEFAULT '',
      year TEXT NOT NULL DEFAULT '',
      current_episode_index INTEGER NOT NULL DEFAULT 0,
      total_episodes INTEGER NOT NULL DEFAULT 1,
      current_time INTEGER NOT NULL DEFAULT 0,
      duration INTEGER NOT NULL DEFAULT 0,
      progress REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, source, video_id)
    );
    CREATE INDEX IF NOT EXISTS idx_play_history_user_updated
      ON user_play_history (user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS user_favorites (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      video_id TEXT NOT NULL,
      source_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      year TEXT NOT NULL DEFAULT '',
      total_episodes INTEGER NOT NULL DEFAULT 0,
      type TEXT NOT NULL DEFAULT '',
      genre TEXT NOT NULL DEFAULT '',
      poster TEXT NOT NULL DEFAULT '',
      added_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, source, video_id)
    );
    CREATE INDEX IF NOT EXISTS idx_favorites_user_added
      ON user_favorites (user_id, added_at DESC);

    CREATE TABLE IF NOT EXISTS user_search_history (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      keyword TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, keyword)
    );
    CREATE INDEX IF NOT EXISTS idx_search_history_user_updated
      ON user_search_history (user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      block_ad_enabled INTEGER NOT NULL DEFAULT 0,
      skip_config_json TEXT NOT NULL DEFAULT '{"enable":false,"intro_time":0,"outro_time":0}',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_verification_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL COLLATE NOCASE,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER DEFAULT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_codes_lookup
      ON email_verification_codes (email, purpose, created_at DESC);
  `);

  // Zenavo usage import storage (independent additive tables; existing business
  // tables above are intentionally left untouched).
  db.exec(`
    CREATE TABLE IF NOT EXISTS zenavo_usage_import_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      service_name TEXT NOT NULL DEFAULT '',
      schema_version INTEGER NOT NULL,
      captured_at TEXT NOT NULL,
      captured_at_unix INTEGER NOT NULL,
      payload_sha256 TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
      batch_size INTEGER NOT NULL DEFAULT 200,
      batch_count INTEGER NOT NULL DEFAULT 0,
      total_points INTEGER NOT NULL DEFAULT 0,
      inserted_count INTEGER NOT NULL DEFAULT 0,
      skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
      series_meta_json TEXT NOT NULL DEFAULT '[]',
      limits_json TEXT NOT NULL DEFAULT '{}',
      error_message TEXT DEFAULT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER DEFAULT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_zenavo_usage_runs_service
      ON zenavo_usage_import_runs (project_id, service_id, id DESC);

    CREATE TABLE IF NOT EXISTS zenavo_usage_samples (
      project_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      service_name TEXT NOT NULL DEFAULT '',
      run_id INTEGER NOT NULL REFERENCES zenavo_usage_import_runs(id) ON DELETE RESTRICT,
      bucket_seconds INTEGER NOT NULL,
      bucket_ts INTEGER NOT NULL,
      bucket_iso TEXT NOT NULL,
      cpu_millicores INTEGER NOT NULL,
      cpu_cores REAL NOT NULL,
      memory_bytes INTEGER NOT NULL,
      memory_mib REAL NOT NULL,
      memory_mb REAL NOT NULL,
      limit_memory_bytes INTEGER DEFAULT NULL,
      limit_cpus REAL DEFAULT NULL,
      requested_hours REAL NOT NULL,
      effective_hours REAL NOT NULL,
      raw_point_json TEXT NOT NULL,
      imported_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, service_id, bucket_seconds, bucket_ts)
    );
    CREATE INDEX IF NOT EXISTS idx_zenavo_usage_samples_service_bucket
      ON zenavo_usage_samples (project_id, service_id, bucket_seconds, bucket_ts);
    CREATE INDEX IF NOT EXISTS idx_zenavo_usage_samples_run
      ON zenavo_usage_samples (run_id);
  `);

  const userCols = new Set(
    db
      .query("PRAGMA table_info(users)")
      .all()
      .map((col) => col.name),
  );
  if (!userCols.has("email")) {
    db.exec("ALTER TABLE users ADD COLUMN email TEXT DEFAULT NULL");
  }
  if (!userCols.has("email_verified")) {
    db.exec("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0");
  }
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email COLLATE NOCASE) WHERE email IS NOT NULL AND email != ''",
  );

  const favCols = new Set(
    db
      .query("PRAGMA table_info(user_favorites)")
      .all()
      .map((col) => col.name),
  );
  if (!favCols.has("source_name")) {
    db.exec("ALTER TABLE user_favorites ADD COLUMN source_name TEXT NOT NULL DEFAULT ''");
  }
  if (!favCols.has("year")) {
    db.exec("ALTER TABLE user_favorites ADD COLUMN year TEXT NOT NULL DEFAULT ''");
  }
  if (!favCols.has("total_episodes")) {
    db.exec("ALTER TABLE user_favorites ADD COLUMN total_episodes INTEGER NOT NULL DEFAULT 0");
  }

  const now = Date.now();
  const userCount = db.query("SELECT COUNT(*) AS cnt FROM users").get().cnt;
  if (userCount === 0) {
    const adminUsername = (process.env.ADMIN_USERNAME || "admin").trim();
    const adminPassword = (
      process.env.ADMIN_PASSWORD ||
      process.env.PASSWORD ||
      "747474"
    ).trim();
    db.query(
      `INSERT INTO users (username, password_hash, role, disabled, token_version, created_at, updated_at)
       VALUES (?, ?, 'owner', 0, 1, ?, ?)`,
    ).run(adminUsername, hashPasswordSync(adminPassword), now, now);
  }

  const siteRow = db
    .query("SELECT value_json FROM site_config WHERE key = 'site'")
    .get();
  if (!siteRow) {
    db.query(
      "INSERT INTO site_config (key, value_json, updated_at) VALUES ('site', ?, ?)",
    ).run(JSON.stringify(getDefaultSiteConfig()), now);
  }

  const danmakuMigrated = db
    .query("SELECT value_json FROM site_config WHERE key = 'migration_default_danmaku_v1'")
    .get();
  if (!danmakuMigrated && DEFAULT_DANMAKU_SOURCES.length > 0) {
    const existingSite = db
      .query("SELECT value_json FROM site_config WHERE key = 'site'")
      .get();
    if (existingSite?.value_json) {
      try {
        const parsed = JSON.parse(existingSite.value_json);
        const currentDanmaku = Array.isArray(parsed.danmakuSources)
          ? parsed.danmakuSources
          : [];
        const normalizeUrl = (u) =>
          String(u || "")
            .trim()
            .replace(/\/+$/, "")
            .toLowerCase();
        const existingUrls = new Set(
          currentDanmaku.map((s) => normalizeUrl(s?.url)).filter(Boolean),
        );
        const toAppend = DEFAULT_DANMAKU_SOURCES.filter((s) => {
          const norm = normalizeUrl(s?.url);
          return norm && !existingUrls.has(norm);
        });
        if (toAppend.length > 0) {
          parsed.danmakuSources = [...currentDanmaku, ...toAppend];
          db.query(
            "UPDATE site_config SET value_json = ?, updated_at = ? WHERE key = 'site'",
          ).run(JSON.stringify(parsed), now);
        }
      } catch {
        // ignore invalid site JSON during migration
      }
    }
    db.query(
      "INSERT OR IGNORE INTO site_config (key, value_json, updated_at) VALUES ('migration_default_danmaku_v1', '1', ?)",
    ).run(now);
  }
}

export function getDb() {
  const dbPath = getDbFilePath();
  if (
    globalThis.__NEXTTV_DB__ &&
    globalThis.__NEXTTV_DB_PATH__ === dbPath
  ) {
    return globalThis.__NEXTTV_DB__;
  }
  const db = new Database(dbPath, { create: true });
  initSchemaAndSeed(db);
  globalThis.__NEXTTV_DB__ = db;
  globalThis.__NEXTTV_DB_PATH__ = dbPath;
  return db;
}

export function resetDbForTests() {
  if (globalThis.__NEXTTV_DB__) {
    try {
      globalThis.__NEXTTV_DB__.close();
    } catch {
      // ignore close error
    }
  }
  globalThis.__NEXTTV_DB__ = null;
  globalThis.__NEXTTV_DB_PATH__ = null;
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email || null,
    emailVerified: Boolean(row.email_verified),
    role: row.role,
    disabled: Boolean(row.disabled),
    tokenVersion: row.token_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function normalizeEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean || clean.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    throw new Error("请输入有效的邮箱地址");
  }
  return clean;
}

export function findUserByUsername(username) {
  if (!username) return null;
  const row = getDb()
    .query("SELECT * FROM users WHERE username = ? COLLATE NOCASE")
    .get(String(username).trim());
  return row || null;
}

export function findUserByEmail(email) {
  if (!email) return null;
  const clean = String(email).trim().toLowerCase();
  if (!clean) return null;
  const row = getDb()
    .query("SELECT * FROM users WHERE email = ? COLLATE NOCASE")
    .get(clean);
  return row || null;
}

export function findUserByIdentifier(identifier) {
  const clean = String(identifier || "").trim();
  if (!clean) return null;
  const byUsername = findUserByUsername(clean);
  if (byUsername) return byUsername;
  if (clean.includes("@")) {
    return findUserByEmail(clean);
  }
  return null;
}

export function findUserById(id) {
  if (!id) return null;
  const row = getDb().query("SELECT * FROM users WHERE id = ?").get(Number(id));
  return row || null;
}

export function listUsersWithStats() {
  const rows = getDb()
    .query(
      `SELECT
         u.id,
         u.username,
         u.email,
         u.email_verified,
         u.role,
         u.disabled,
         u.token_version,
         u.created_at,
         u.updated_at,
         (SELECT COUNT(*) FROM user_play_history h WHERE h.user_id = u.id) AS history_count,
         (SELECT COUNT(*) FROM user_favorites f WHERE f.user_id = u.id) AS favorite_count
       FROM users u
       ORDER BY CASE
         WHEN u.role = 'owner' THEN 0
         WHEN u.role = 'admin' THEN 1
         ELSE 2
       END, u.id ASC`,
    )
    .all();

  return rows.map((row) => ({
    ...sanitizeUser(row),
    historyCount: row.history_count || 0,
    favoriteCount: row.favorite_count || 0,
  }));
}

export async function createUser({
  username,
  password,
  role = "user",
  email = null,
  emailVerified = false,
}) {
  const cleanName = String(username || "").trim();
  if (!/^[a-zA-Z0-9_.\-\u4e00-\u9fa5]{2,32}$/.test(cleanName)) {
    throw new Error("用户名需为 2-32 位字母、数字、中文或 _ . -");
  }
  if (!password || String(password).length < 4) {
    throw new Error("密码长度至少为 4 位");
  }
  let cleanEmail = null;
  if (email !== null && email !== undefined && String(email).trim() !== "") {
    cleanEmail = normalizeEmail(email);
    if (findUserByEmail(cleanEmail)) {
      throw new Error("该邮箱已被其他账户绑定");
    }
  }
  const cleanRole = role === "admin" ? "admin" : "user";
  const existing = findUserByUsername(cleanName);
  if (existing) {
    throw new Error("用户名已存在");
  }
  const now = Date.now();
  const hash = await hashPassword(password);
  const res = getDb()
    .query(
      `INSERT INTO users (username, email, email_verified, password_hash, role, disabled, token_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)`,
    )
    .run(
      cleanName,
      cleanEmail,
      cleanEmail && emailVerified ? 1 : 0,
      hash,
      cleanRole,
      now,
      now,
    );
  return sanitizeUser(findUserById(res.lastInsertRowid));
}

function countActiveAdminsExcluding(userId) {
  return getDb()
    .query(
      "SELECT COUNT(*) AS cnt FROM users WHERE role IN ('owner', 'admin') AND disabled = 0 AND id != ?",
    )
    .get(Number(userId)).cnt;
}

function countActiveOwnersExcluding(userId) {
  return getDb()
    .query(
      "SELECT COUNT(*) AS cnt FROM users WHERE role = 'owner' AND disabled = 0 AND id != ?",
    )
    .get(Number(userId)).cnt;
}

export async function updateUserByAdmin(id, updates, actor = null) {
  const user = findUserById(id);
  if (!user) {
    throw new Error("用户不存在");
  }

  if (actor) {
    if (user.role === "owner" && actor.role !== "owner") {
      throw new Error("仅站长可操作站长账户");
    }
    if (
      user.role === "admin" &&
      actor.role !== "owner" &&
      Number(user.id) !== Number(actor.id)
    ) {
      throw new Error("仅站长可管理其他管理员账户");
    }
    if (updates.role === "admin" && actor.role !== "owner" && user.role !== "admin") {
      throw new Error("仅站长可设置管理员角色");
    }
  }

  if (updates.role === "owner" && user.role !== "owner") {
    throw new Error("不支持将账户角色设为站长");
  }

  const nextRole =
    updates.role !== undefined
      ? updates.role === "owner" && user.role === "owner"
        ? "owner"
        : updates.role === "admin"
          ? "admin"
          : "user"
      : user.role;
  const nextDisabled =
    updates.disabled !== undefined ? (updates.disabled ? 1 : 0) : user.disabled;

  const isRemovingActiveOwner =
    user.role === "owner" &&
    user.disabled === 0 &&
    (nextRole !== "owner" || nextDisabled === 1);

  if (isRemovingActiveOwner && countActiveOwnersExcluding(user.id) === 0) {
    throw new Error("至少需保留一名处于启用状态的站长");
  }

  const isRemovingActiveAdmin =
    isAdminRole(user.role) &&
    user.disabled === 0 &&
    (!isAdminRole(nextRole) || nextDisabled === 1);

  if (isRemovingActiveAdmin && countActiveAdminsExcluding(user.id) === 0) {
    throw new Error("至少需保留一名处于启用状态的管理员");
  }

  const now = Date.now();
  let nextPasswordHash = user.password_hash;
  let nextTokenVersion = user.token_version;
  let nextEmail = user.email || null;
  let nextEmailVerified = user.email_verified ? 1 : 0;

  if (updates.email !== undefined) {
    const rawEmail = String(updates.email || "").trim();
    if (!rawEmail) {
      nextEmail = null;
      nextEmailVerified = 0;
    } else {
      const cleanEmail = normalizeEmail(rawEmail);
      const conflict = findUserByEmail(cleanEmail);
      if (conflict && Number(conflict.id) !== Number(user.id)) {
        throw new Error("该邮箱已被其他账户绑定");
      }
      if (cleanEmail !== (user.email || "").toLowerCase()) {
        nextEmail = cleanEmail;
        nextEmailVerified = updates.emailVerified ? 1 : 0;
      }
    }
  }

  if (updates.password !== undefined && String(updates.password).length > 0) {
    if (String(updates.password).length < 4) {
      throw new Error("新密码长度至少为 4 位");
    }
    nextPasswordHash = await hashPassword(updates.password);
    nextTokenVersion += 1;
  } else if (nextDisabled !== user.disabled || nextRole !== user.role) {
    nextTokenVersion += 1;
  }

  getDb()
    .query(
      `UPDATE users
       SET email = ?, email_verified = ?, password_hash = ?, role = ?, disabled = ?, token_version = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      nextEmail,
      nextEmailVerified,
      nextPasswordHash,
      nextRole,
      nextDisabled,
      nextTokenVersion,
      now,
      user.id,
    );

  return sanitizeUser(findUserById(user.id));
}

function hashEmailVerificationCode(purpose, email, code) {
  const secret = process.env.SESSION_SECRET?.trim() || "nexttv-dev-secret";
  return crypto
    .createHmac("sha256", secret)
    .update(`${purpose}:${email}:${code}`)
    .digest("hex");
}

function generateSixDigitCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 1000000).padStart(6, "0");
}

export function createEmailVerificationCode({ email, purpose, userId = null }) {
  const cleanEmail = normalizeEmail(email);
  if (!["register", "reset_password", "bind_email"].includes(purpose)) {
    throw new Error("不支持的验证类型");
  }

  const db = getDb();
  const now = Date.now();
  db.query("DELETE FROM email_verification_codes WHERE created_at < ?").run(
    now - 24 * 60 * 60 * 1000,
  );

  const latest = db
    .query(
      `SELECT created_at FROM email_verification_codes
       WHERE email = ? COLLATE NOCASE AND purpose = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(cleanEmail, purpose);
  if (latest && now - latest.created_at < EMAIL_CODE_COOLDOWN_MS) {
    const waitSec = Math.ceil((EMAIL_CODE_COOLDOWN_MS - (now - latest.created_at)) / 1000);
    throw new Error(`发送过于频繁，请 ${waitSec} 秒后再试`);
  }

  const hourlyCount = db
    .query(
      `SELECT COUNT(*) AS cnt FROM email_verification_codes
       WHERE email = ? COLLATE NOCASE AND created_at >= ?`,
    )
    .get(cleanEmail, now - 60 * 60 * 1000).cnt;
  if (hourlyCount >= EMAIL_CODE_MAX_PER_HOUR) {
    throw new Error("该邮箱发送验证码次数过多，请一小时后再试");
  }

  db.query(
    `UPDATE email_verification_codes
     SET consumed_at = ?
     WHERE email = ? COLLATE NOCASE AND purpose = ? AND consumed_at IS NULL`,
  ).run(now, cleanEmail, purpose);

  const code = generateSixDigitCode();
  const codeHash = hashEmailVerificationCode(purpose, cleanEmail, code);
  const expiresAt = now + EMAIL_CODE_TTL_MS;
  const res = db
    .query(
      `INSERT INTO email_verification_codes (email, purpose, code_hash, user_id, attempts, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, ?, 0, ?, NULL, ?)`,
    )
    .run(cleanEmail, purpose, codeHash, userId, expiresAt, now);

  return { id: Number(res.lastInsertRowid), code, expiresAt };
}

export function deleteEmailVerificationCodeById(codeId) {
  if (!codeId) return;
  getDb()
    .query("DELETE FROM email_verification_codes WHERE id = ?")
    .run(Number(codeId));
}

export function verifyAndConsumeEmailCode({ email, purpose, code }) {
  const cleanEmail = normalizeEmail(email);
  const cleanCode = String(code || "").trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error("请输入 6 位数字验证码");
  }

  const db = getDb();
  const now = Date.now();
  const row = db
    .query(
      `SELECT * FROM email_verification_codes
       WHERE email = ? COLLATE NOCASE AND purpose = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(cleanEmail, purpose);

  if (!row) {
    throw new Error("请先获取邮箱验证码");
  }
  if (now > row.expires_at) {
    db.query("UPDATE email_verification_codes SET consumed_at = ? WHERE id = ?").run(
      now,
      row.id,
    );
    throw new Error("验证码已过期，请重新获取");
  }
  if (row.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
    db.query("UPDATE email_verification_codes SET consumed_at = ? WHERE id = ?").run(
      now,
      row.id,
    );
    throw new Error("验证码错误次数过多，请重新获取");
  }

  const expectedHex = hashEmailVerificationCode(purpose, cleanEmail, cleanCode);
  const actualBuf = Buffer.from(row.code_hash, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const matched =
    actualBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(actualBuf, expectedBuf);

  if (!matched) {
    const nextAttempts = row.attempts + 1;
    if (nextAttempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      db.query(
        "UPDATE email_verification_codes SET attempts = ?, consumed_at = ? WHERE id = ?",
      ).run(nextAttempts, now, row.id);
      throw new Error("验证码错误次数过多，请重新获取");
    }
    db.query("UPDATE email_verification_codes SET attempts = ? WHERE id = ?").run(
      nextAttempts,
      row.id,
    );
    throw new Error("验证码不正确");
  }

  db.query("UPDATE email_verification_codes SET consumed_at = ? WHERE id = ?").run(
    now,
    row.id,
  );
  return true;
}

export function bindUserEmail(userId, email) {
  const user = findUserById(userId);
  if (!user) {
    throw new Error("用户不存在");
  }
  const cleanEmail = normalizeEmail(email);
  const existing = findUserByEmail(cleanEmail);
  if (existing && Number(existing.id) !== Number(user.id)) {
    throw new Error("该邮箱已被其他账户绑定");
  }
  const now = Date.now();
  getDb()
    .query(
      "UPDATE users SET email = ?, email_verified = 1, updated_at = ? WHERE id = ?",
    )
    .run(cleanEmail, now, user.id);
  return sanitizeUser(findUserById(user.id));
}

export async function resetPasswordByEmail(email, newPassword) {
  const cleanEmail = normalizeEmail(email);
  if (!newPassword || String(newPassword).length < 4) {
    throw new Error("新密码长度至少为 4 位");
  }
  const user = findUserByEmail(cleanEmail);
  if (!user) {
    throw new Error("该邮箱未绑定账户");
  }
  if (user.disabled) {
    throw new Error("该账户已被管理员禁用");
  }
  const hash = await hashPassword(newPassword);
  const now = Date.now();
  getDb()
    .query(
      "UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?",
    )
    .run(hash, now, user.id);
  return sanitizeUser(findUserById(user.id));
}

export async function changeOwnPassword(id, currentPassword, newPassword) {
  const user = findUserById(id);
  if (!user) {
    throw new Error("用户不存在");
  }
  const ok = await verifyPassword(currentPassword, user.password_hash);
  if (!ok) {
    throw new Error("当前密码不正确");
  }
  if (!newPassword || String(newPassword).length < 4) {
    throw new Error("新密码长度至少为 4 位");
  }
  const hash = await hashPassword(newPassword);
  const now = Date.now();
  getDb()
    .query(
      `UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?`,
    )
    .run(hash, now, user.id);
  return findUserById(user.id);
}

export function deleteUserByAdmin(targetId, actorOrId) {
  const target = findUserById(targetId);
  if (!target) {
    throw new Error("用户不存在");
  }
  const actorId =
    typeof actorOrId === "object" && actorOrId !== null ? actorOrId.id : actorOrId;
  const actorRole =
    typeof actorOrId === "object" && actorOrId !== null ? actorOrId.role : null;

  if (Number(target.id) === Number(actorId)) {
    throw new Error("不能删除当前登录的管理员账户");
  }
  if (actorRole) {
    if (target.role === "owner" && actorRole !== "owner") {
      throw new Error("仅站长可删除站长账户");
    }
    if (target.role === "admin" && actorRole !== "owner") {
      throw new Error("仅站长可删除管理员账户");
    }
  }
  if (
    target.role === "owner" &&
    target.disabled === 0 &&
    countActiveOwnersExcluding(target.id) === 0
  ) {
    throw new Error("不能删除最后一名启用中的站长");
  }
  if (
    isAdminRole(target.role) &&
    target.disabled === 0 &&
    countActiveAdminsExcluding(target.id) === 0
  ) {
    throw new Error("不能删除最后一名启用中的管理员");
  }
  getDb().query("DELETE FROM users WHERE id = ?").run(target.id);
  return true;
}

export function getSiteConfig() {
  const defaults = getDefaultSiteConfig();
  const row = getDb()
    .query("SELECT value_json FROM site_config WHERE key = 'site'")
    .get();
  if (!row) return defaults;
  try {
    const parsed = JSON.parse(row.value_json);
    return {
      ...defaults,
      ...parsed,
      videoSources: Array.isArray(parsed.videoSources)
        ? parsed.videoSources
        : defaults.videoSources,
      danmakuSources: Array.isArray(parsed.danmakuSources)
        ? parsed.danmakuSources
        : defaults.danmakuSources,
    };
  } catch {
    return defaults;
  }
}

export function updateSiteConfig(patch) {
  const current = getSiteConfig();
  const nextSiteName =
    typeof patch.siteName === "string" && patch.siteName.trim()
      ? patch.siteName.trim().slice(0, 64)
      : current.siteName;
  const nextSiteTitle =
    typeof patch.siteTitle === "string"
      ? (patch.siteTitle.trim() || nextSiteName).slice(0, 80)
      : current.siteTitle || nextSiteName;
  const next = {
    siteName: nextSiteName,
    siteTitle: nextSiteTitle,
    siteSubtitle:
      typeof patch.siteSubtitle === "string"
        ? patch.siteSubtitle.trim().slice(0, 120)
        : current.siteSubtitle || "让观影回归简单",
    announcement:
      typeof patch.announcement === "string"
        ? patch.announcement.trim().slice(0, 500)
        : current.announcement,
    allowRegistration:
      typeof patch.allowRegistration === "boolean"
        ? patch.allowRegistration
        : current.allowRegistration,
    requireEmailVerification:
      typeof patch.requireEmailVerification === "boolean"
        ? patch.requireEmailVerification
        : current.requireEmailVerification !== false,
    allowUserCustomSources:
      typeof patch.allowUserCustomSources === "boolean"
        ? patch.allowUserCustomSources
        : current.allowUserCustomSources,
    videoSources: Array.isArray(patch.videoSources)
      ? patch.videoSources
          .map((s, idx) => ({
            id: String(s?.id || `src_${Date.now()}_${idx}`),
            name: String(s?.name || "").trim(),
            key: String(s?.key || "").trim(),
            url: String(s?.url || "").trim(),
            description: String(s?.description || "").trim(),
            enabled: s?.enabled !== false,
            type: "video",
          }))
          .filter((s) => s.name && /^https?:\/\//i.test(s.url))
      : current.videoSources,
    danmakuSources: Array.isArray(patch.danmakuSources)
      ? patch.danmakuSources
          .map((s, idx) => ({
            id: String(s?.id || `dm_${Date.now()}_${idx}`),
            name: String(s?.name || "").trim(),
            url: String(s?.url || "").trim(),
            enabled: s?.enabled !== false,
            type: "danmaku",
          }))
          .filter((s) => s.name && /^https?:\/\//i.test(s.url))
      : current.danmakuSources,
    doubanProxy:
      typeof patch.doubanProxy === "string" && patch.doubanProxy.trim()
        ? patch.doubanProxy.trim()
        : current.doubanProxy,
    doubanImageProxy:
      typeof patch.doubanImageProxy === "string" && patch.doubanImageProxy.trim()
        ? patch.doubanImageProxy.trim()
        : current.doubanImageProxy,
  };

  getDb()
    .query(
      `INSERT INTO site_config (key, value_json, updated_at)
       VALUES ('site', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    )
    .run(JSON.stringify(next), Date.now());

  return next;
}

export function getUserPlayHistory(userId) {
  const rows = getDb()
    .query(
      `SELECT * FROM user_play_history
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`,
    )
    .all(Number(userId), MAX_PLAY_HISTORY);

  return rows.map((r) => ({
    source: r.source,
    source_name: r.source_name,
    id: r.video_id,
    title: r.title,
    poster: r.poster,
    year: r.year,
    currentEpisodeIndex: r.current_episode_index,
    totalEpisodes: r.total_episodes,
    currentTime: r.current_time,
    duration: r.duration,
    progress: r.progress,
    updatedAt: r.updated_at,
  }));
}

export function upsertUserPlayHistory(userId, record) {
  const uid = Number(userId);
  const source = String(record?.source || "").trim();
  const videoId = String(record?.id ?? "").trim();
  if (!source || !videoId) {
    throw new Error("缺少 source 或 id");
  }
  const currentTime = Math.max(0, Math.floor(Number(record.currentTime) || 0));
  const duration = Math.max(0, Math.floor(Number(record.duration) || 0));
  const progress =
    duration > 0
      ? Number(record.progress ?? (currentTime / duration) * 100)
      : Number(record.progress || 0);
  const now = Number(record.updatedAt) || Date.now();

  const db = getDb();
  db.query(
    `INSERT INTO user_play_history (
       user_id, source, video_id, source_name, title, poster, year,
       current_episode_index, total_episodes, current_time, duration, progress, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, source, video_id) DO UPDATE SET
       source_name = excluded.source_name,
       title = excluded.title,
       poster = excluded.poster,
       year = excluded.year,
       current_episode_index = excluded.current_episode_index,
       total_episodes = excluded.total_episodes,
       current_time = excluded.current_time,
       duration = excluded.duration,
       progress = excluded.progress,
       updated_at = excluded.updated_at`,
  ).run(
    uid,
    source,
    videoId,
    String(record.source_name || ""),
    String(record.title || ""),
    String(record.poster || ""),
    String(record.year ?? ""),
    Math.max(0, Math.floor(Number(record.currentEpisodeIndex) || 0)),
    Math.max(1, Math.floor(Number(record.totalEpisodes) || 1)),
    currentTime,
    duration,
    progress,
    now,
  );

  db.query(
    `DELETE FROM user_play_history
     WHERE user_id = ?
       AND rowid NOT IN (
         SELECT rowid FROM user_play_history
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT ?
       )`,
  ).run(uid, uid, MAX_PLAY_HISTORY);

  return getUserPlayHistory(uid);
}

export function deleteUserPlayHistory(userId, source, videoId) {
  const uid = Number(userId);
  if (source && videoId !== undefined && videoId !== null) {
    getDb()
      .query(
        "DELETE FROM user_play_history WHERE user_id = ? AND source = ? AND video_id = ?",
      )
      .run(uid, String(source), String(videoId));
  } else {
    getDb().query("DELETE FROM user_play_history WHERE user_id = ?").run(uid);
  }
  return getUserPlayHistory(uid);
}

export function getUserFavorites(userId) {
  const rows = getDb()
    .query(
      `SELECT * FROM user_favorites WHERE user_id = ? ORDER BY added_at DESC`,
    )
    .all(Number(userId));

  return rows.map((r) => ({
    source: r.source,
    id: r.video_id,
    source_name: r.source_name || "",
    year: r.year || "",
    total_episodes: Number(r.total_episodes || 0),
    title: r.title,
    type: r.type,
    genre: r.genre,
    poster: r.poster,
    addedAt: r.added_at,
  }));
}

export function upsertUserFavorite(userId, item) {
  const uid = Number(userId);
  const source = String(item?.source || "").trim();
  const videoId = String(item?.id ?? "").trim();
  if (!source || !videoId) {
    throw new Error("缺少 source 或 id");
  }
  const now = Number(item.addedAt) || Date.now();
  getDb()
    .query(
      `INSERT INTO user_favorites (user_id, source, video_id, source_name, title, year, total_episodes, type, genre, poster, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, source, video_id) DO UPDATE SET
         source_name = excluded.source_name,
         title = excluded.title,
         year = excluded.year,
         total_episodes = excluded.total_episodes,
         type = excluded.type,
         genre = excluded.genre,
         poster = excluded.poster`,
    )
    .run(
      uid,
      source,
      videoId,
      String(item.source_name || ""),
      String(item.title || ""),
      String(item.year ?? ""),
      Math.max(0, Math.floor(Number(item.total_episodes ?? item.totalEpisodes) || 0)),
      String(item.type || ""),
      String(item.genre || ""),
      String(item.poster || ""),
      now,
    );
  return getUserFavorites(uid);
}

export function deleteUserFavorite(userId, source, videoId) {
  const uid = Number(userId);
  if (source && videoId !== undefined && videoId !== null) {
    getDb()
      .query(
        "DELETE FROM user_favorites WHERE user_id = ? AND source = ? AND video_id = ?",
      )
      .run(uid, String(source), String(videoId));
  } else {
    getDb().query("DELETE FROM user_favorites WHERE user_id = ?").run(uid);
  }
  return getUserFavorites(uid);
}

export function getUserSearchHistory(userId) {
  const rows = getDb()
    .query(
      `SELECT keyword FROM user_search_history WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?`,
    )
    .all(Number(userId), MAX_SEARCH_HISTORY);
  return rows.map((r) => r.keyword);
}

export function upsertUserSearchHistory(userId, keyword) {
  const uid = Number(userId);
  const clean = String(keyword || "").trim();
  if (!clean) return getUserSearchHistory(uid);
  const db = getDb();
  db.query(
    `INSERT INTO user_search_history (user_id, keyword, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, keyword) DO UPDATE SET updated_at = excluded.updated_at`,
  ).run(uid, clean, Date.now());

  db.query(
    `DELETE FROM user_search_history
     WHERE user_id = ?
       AND rowid NOT IN (
         SELECT rowid FROM user_search_history
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT ?
       )`,
  ).run(uid, uid, MAX_SEARCH_HISTORY);

  return getUserSearchHistory(uid);
}

export function deleteUserSearchHistory(userId, keyword) {
  const uid = Number(userId);
  if (keyword) {
    getDb()
      .query("DELETE FROM user_search_history WHERE user_id = ? AND keyword = ?")
      .run(uid, String(keyword));
  } else {
    getDb()
      .query("DELETE FROM user_search_history WHERE user_id = ?")
      .run(uid);
  }
  return getUserSearchHistory(uid);
}

export function getUserPreferences(userId) {
  const defaults = {
    blockAdEnabled: false,
    skipConfig: { enable: false, intro_time: 0, outro_time: 0 },
  };
  const row = getDb()
    .query("SELECT * FROM user_preferences WHERE user_id = ?")
    .get(Number(userId));
  if (!row) return defaults;
  let skipConfig = defaults.skipConfig;
  try {
    skipConfig = {
      ...defaults.skipConfig,
      ...JSON.parse(row.skip_config_json || "{}"),
    };
  } catch {
    skipConfig = defaults.skipConfig;
  }
  return {
    blockAdEnabled: Boolean(row.block_ad_enabled),
    skipConfig,
  };
}

export function upsertUserPreferences(userId, patch) {
  const uid = Number(userId);
  const current = getUserPreferences(uid);
  const nextBlockAd =
    typeof patch.blockAdEnabled === "boolean"
      ? patch.blockAdEnabled
      : current.blockAdEnabled;
  const nextSkip =
    patch.skipConfig && typeof patch.skipConfig === "object"
      ? {
          enable: Boolean(patch.skipConfig.enable),
          intro_time: Math.max(0, Number(patch.skipConfig.intro_time) || 0),
          outro_time: Math.max(0, Number(patch.skipConfig.outro_time) || 0),
        }
      : current.skipConfig;

  getDb()
    .query(
      `INSERT INTO user_preferences (user_id, block_ad_enabled, skip_config_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         block_ad_enabled = excluded.block_ad_enabled,
         skip_config_json = excluded.skip_config_json,
         updated_at = excluded.updated_at`,
    )
    .run(uid, nextBlockAd ? 1 : 0, JSON.stringify(nextSkip), Date.now());

  return getUserPreferences(uid);
}
