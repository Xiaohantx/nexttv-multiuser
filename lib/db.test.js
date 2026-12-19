import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  bindUserEmail,
  changeOwnPassword,
  createEmailVerificationCode,
  createUser,
  deleteUserByAdmin,
  deleteUserFavorite,
  deleteUserPlayHistory,
  findUserByEmail,
  findUserByIdentifier,
  findUserByUsername,
  getDb,
  getSiteConfig,
  getUserFavorites,
  getUserPlayHistory,
  getUserPreferences,
  getUserSearchHistory,
  listUsersWithStats,
  resetDbForTests,
  resetPasswordByEmail,
  updateSiteConfig,
  updateUserByAdmin,
  upsertUserFavorite,
  upsertUserPlayHistory,
  upsertUserPreferences,
  upsertUserSearchHistory,
  verifyAndConsumeEmailCode,
  verifyPassword,
} from "./db.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexttv-db-test-"));

beforeEach(() => {
  resetDbForTests();
  for (const f of fs.readdirSync(tmpDir)) {
    fs.rmSync(path.join(tmpDir, f), { force: true, recursive: true });
  }
  process.env.DATA_DIR = tmpDir;
  process.env.ADMIN_USERNAME = "admin";
  process.env.ADMIN_PASSWORD = "initpass";
});

afterAll(() => {
  resetDbForTests();
  fs.rmSync(tmpDir, { force: true, recursive: true });
});

describe("multi-user SQLite db layer", () => {
  test("seeds default owner user and site config", async () => {
    const owner = findUserByUsername("admin");
    expect(owner).toBeTruthy();
    expect(owner.role).toBe("owner");
    expect(await verifyPassword("initpass", owner.password_hash)).toBe(true);

    const cfg = getSiteConfig();
    expect(cfg.allowRegistration).toBe(false);
    expect(cfg.allowUserCustomSources).toBe(false);
    expect(Array.isArray(cfg.videoSources)).toBe(true);
  });

  test("isolates play history, favorites, search history, and prefs per user", async () => {
    const admin = findUserByUsername("admin");
    const alice = await createUser({ username: "alice", password: "alice123" });
    const bob = await createUser({ username: "bob", password: "bob12345" });

    upsertUserPlayHistory(alice.id, {
      source: "dytt",
      id: "1001",
      source_name: "电影天堂",
      title: "流浪地球",
      currentEpisodeIndex: 2,
      totalEpisodes: 10,
      currentTime: 325,
      duration: 2400,
    });

    upsertUserFavorite(alice.id, {
      source: "dytt",
      id: "1001",
      source_name: "电影天堂",
      year: "2023",
      total_episodes: 1,
      title: "流浪地球",
      type: "movie",
    });

    upsertUserSearchHistory(alice.id, "科幻");
    upsertUserPreferences(alice.id, {
      blockAdEnabled: true,
      skipConfig: { enable: true, intro_time: 90, outro_time: 120 },
    });

    expect(getUserPlayHistory(alice.id)).toHaveLength(1);
    expect(getUserPlayHistory(alice.id)[0].currentTime).toBe(325);
    expect(getUserPlayHistory(bob.id)).toHaveLength(0);
    expect(getUserPlayHistory(admin.id)).toHaveLength(0);

    const favs = getUserFavorites(alice.id);
    expect(favs).toHaveLength(1);
    expect(favs[0].source_name).toBe("电影天堂");
    expect(favs[0].year).toBe("2023");
    expect(favs[0].total_episodes).toBe(1);
    expect(getUserFavorites(bob.id)).toHaveLength(0);

    expect(getUserSearchHistory(alice.id)).toEqual(["科幻"]);
    expect(getUserSearchHistory(bob.id)).toEqual([]);

    expect(getUserPreferences(alice.id).blockAdEnabled).toBe(true);
    expect(getUserPreferences(bob.id).blockAdEnabled).toBe(false);

    deleteUserPlayHistory(alice.id, "dytt", "1001");
    expect(getUserPlayHistory(alice.id)).toHaveLength(0);
    deleteUserFavorite(alice.id, "dytt", "1001");
    expect(getUserFavorites(alice.id)).toHaveLength(0);
  });

  test("protects owner/admin hierarchy and invalidates tokenVersion on password change", async () => {
    const owner = findUserByUsername("admin");
    await expect(
      updateUserByAdmin(owner.id, { role: "user" }, owner),
    ).rejects.toThrow();
    await expect(
      updateUserByAdmin(owner.id, { disabled: true }, owner),
    ).rejects.toThrow();
    expect(() => deleteUserByAdmin(owner.id, owner)).toThrow();

    const subAdmin = await createUser({
      username: "subadmin",
      password: "subpass1",
      role: "admin",
    });
    const subAdmin2 = await createUser({
      username: "subadmin2",
      password: "subpass2",
      role: "admin",
    });
    await expect(
      updateUserByAdmin(owner.id, { disabled: true }, subAdmin),
    ).rejects.toThrow();
    await expect(
      updateUserByAdmin(subAdmin2.id, { disabled: true }, subAdmin),
    ).rejects.toThrow();
    expect(() => deleteUserByAdmin(owner.id, subAdmin)).toThrow();
    expect(() => deleteUserByAdmin(subAdmin2.id, subAdmin)).toThrow();

    const alice = await createUser({ username: "alice", password: "alice123" });
    await expect(
      updateUserByAdmin(alice.id, { role: "admin" }, subAdmin),
    ).rejects.toThrow();
    const promotedAlice = await updateUserByAdmin(
      alice.id,
      { role: "admin" },
      owner,
    );
    expect(promotedAlice.role).toBe("admin");

    const oldTokenVer = promotedAlice.tokenVersion;
    const updatedAlice = await changeOwnPassword(alice.id, "alice123", "newpass99");
    expect(updatedAlice.token_version).toBe(oldTokenVer + 1);
    expect(await verifyPassword("newpass99", updatedAlice.password_hash)).toBe(true);

    const stats = listUsersWithStats();
    expect(stats.length).toBe(4);
    expect(stats[0].role).toBe("owner");
  });

  test("persists admin site config updates", () => {
    const updated = updateSiteConfig({
      siteName: "私享影院",
      siteTitle: "私享影院 - 私人片库",
      siteSubtitle: "高清随心看",
      announcement: "欢迎回家看片",
      allowRegistration: true,
      requireEmailVerification: false,
      allowUserCustomSources: true,
      videoSources: [
        {
          id: "v1",
          name: "测试源",
          key: "test",
          url: "https://example.com/api.php/provide/vod",
          enabled: true,
        },
      ],
    });
    expect(updated.siteName).toBe("私享影院");
    expect(updated.siteTitle).toBe("私享影院 - 私人片库");
    expect(updated.siteSubtitle).toBe("高清随心看");
    expect(updated.allowRegistration).toBe(true);
    expect(updated.requireEmailVerification).toBe(false);
    expect(getSiteConfig().videoSources).toHaveLength(1);
    expect(getSiteConfig().videoSources[0].key).toBe("test");
  });

  test("supports email uniqueness, verification codes, binding, and password reset", async () => {
    const u1 = await createUser({
      username: "mailuser1",
      password: "pass1234",
      email: "User1@Example.COM",
      emailVerified: true,
    });
    expect(u1.email).toBe("user1@example.com");
    expect(u1.emailVerified).toBe(true);
    expect(findUserByEmail("USER1@example.com")?.id).toBe(u1.id);
    expect(findUserByIdentifier("user1@example.com")?.id).toBe(u1.id);

    await expect(
      createUser({
        username: "mailuser2",
        password: "pass1234",
        email: "user1@example.com",
      }),
    ).rejects.toThrow("已被其他账户绑定");

    // 60s cooldown & 5 max attempts & single consumption
    const created = createEmailVerificationCode({
      email: "user2@example.com",
      purpose: "register",
    });
    expect(created.code).toMatch(/^\d{6}$/);
    expect(() =>
      createEmailVerificationCode({
        email: "user2@example.com",
        purpose: "register",
      }),
    ).toThrow("发送过于频繁");

    expect(() =>
      verifyAndConsumeEmailCode({
        email: "user2@example.com",
        purpose: "register",
        code: created.code === "000000" ? "111111" : "000000",
      }),
    ).toThrow("验证码不正确");

    expect(
      verifyAndConsumeEmailCode({
        email: "user2@example.com",
        purpose: "register",
        code: created.code,
      }),
    ).toBe(true);

    // Reusing consumed code must fail
    expect(() =>
      verifyAndConsumeEmailCode({
        email: "user2@example.com",
        purpose: "register",
        code: created.code,
      }),
    ).toThrow("请先获取邮箱验证码");

    // Lock after 5 bad attempts
    const badCodeAttempt = createEmailVerificationCode({
      email: "lock@example.com",
      purpose: "bind_email",
    });
    const wrongCode = badCodeAttempt.code === "999999" ? "888888" : "999999";
    for (let i = 0; i < 4; i += 1) {
      expect(() =>
        verifyAndConsumeEmailCode({
          email: "lock@example.com",
          purpose: "bind_email",
          code: wrongCode,
        }),
      ).toThrow("验证码不正确");
    }
    expect(() =>
      verifyAndConsumeEmailCode({
        email: "lock@example.com",
        purpose: "bind_email",
        code: wrongCode,
      }),
    ).toThrow("错误次数过多");

    // Bind email + reset password increments tokenVersion
    const plainUser = await createUser({
      username: "plainu",
      password: "oldpass1",
    });
    const bound = bindUserEmail(plainUser.id, "plain@example.com");
    expect(bound.email).toBe("plain@example.com");
    expect(bound.emailVerified).toBe(true);

    const resetUser = await resetPasswordByEmail("plain@example.com", "newpass9");
    expect(resetUser.tokenVersion).toBe(plainUser.tokenVersion + 1);
    const reloaded = findUserByUsername("plainu");
    expect(await verifyPassword("newpass9", reloaded.password_hash)).toBe(true);
  });

  test("applies low-memory SQLite PRAGMAs without changing data semantics", () => {
    const db = getDb();
    expect(db.query("PRAGMA journal_mode").get().journal_mode).toBe("wal");
    expect(db.query("PRAGMA cache_size").get().cache_size).toBe(-1024);
    expect(db.query("PRAGMA temp_store").get().temp_store).toBe(1);
    expect(db.query("PRAGMA journal_size_limit").get().journal_size_limit).toBe(
      4194304,
    );
    expect(db.query("PRAGMA foreign_keys").get().foreign_keys).toBe(1);
  });

  test("seeds 3 community danmaku sources once and respects admin removal across re-init", () => {
    const initial = getSiteConfig();
    expect(initial.danmakuSources).toHaveLength(3);
    expect(initial.danmakuSources.map((s) => s.id)).toEqual([
      "dm_paejay",
      "dm_xiaosutang",
      "dm_handsome923",
    ]);

    updateSiteConfig({ danmakuSources: [] });
    expect(getSiteConfig().danmakuSources).toEqual([]);

    resetDbForTests();
    expect(getSiteConfig().danmakuSources).toEqual([]);
  });
});
