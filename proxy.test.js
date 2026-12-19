import { beforeAll, describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { buildPublicRedirectUrl, proxy } from "./proxy.js";
import { createSeleneAuthCookieValue } from "./lib/session-token.js";

beforeAll(() => {
  process.env.SESSION_SECRET = "test-proxy-secret-value-for-bun-unit-tests";
});

function makeRequest(path, headers = {}) {
  return new NextRequest(`http://localhost:3000${path}`, { headers });
}

describe("proxy public redirect URL", () => {
  test("keeps direct HTTP requests on the request origin", async () => {
    const res = await proxy(makeRequest("/"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/login?error=unauthenticated",
    );
  });

  test("uses forwarded HTTPS origin behind a reverse proxy", async () => {
    const res = await proxy(
      makeRequest("/", {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "video.mayday.cool",
      }),
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "https://video.mayday.cool/login?error=unauthenticated",
    );
    expect(res.headers.get("location")).not.toContain("localhost:3000");
  });

  test("uses the first value of multi-hop forwarded headers", async () => {
    const res = await proxy(
      makeRequest("/", {
        "x-forwarded-proto": "https, http",
        "x-forwarded-host": "video.mayday.cool, internal-proxy:8080",
      }),
    );
    expect(res.headers.get("location")).toBe(
      "https://video.mayday.cool/login?error=unauthenticated",
    );

    const url = buildPublicRedirectUrl(
      makeRequest("/", {
        "x-forwarded-proto": " HTTPS , http ",
        "x-forwarded-host": " Video.Mayday.Cool:443 , 10.0.0.2:8080 ",
      }),
      "/login",
      { error: "expired" },
    );
    expect(url.href).toBe("https://video.mayday.cool/login?error=expired");
  });

  test("falls back to the request origin for missing or invalid headers", async () => {
    const invalidHeaders = [
      { "x-forwarded-proto": "ftp", "x-forwarded-host": "video.mayday.cool" },
      { "x-forwarded-proto": "javascript", "x-forwarded-host": "video.mayday.cool" },
      { "x-forwarded-proto": "https", "x-forwarded-host": "video.mayday.cool/path" },
      { "x-forwarded-proto": "https", "x-forwarded-host": "user@video.mayday.cool" },
      { "x-forwarded-proto": "https", "x-forwarded-host": "-bad.example.com" },
      { "x-forwarded-proto": "https" },
      { "x-forwarded-host": "video.mayday.cool" },
    ];

    for (const headers of invalidHeaders) {
      const res = await proxy(makeRequest("/", headers));
      expect(res.headers.get("location")).toBe(
        "http://localhost:3000/login?error=unauthenticated",
      );
    }
  });

  test("applies the forwarded origin to every redirect branch", async () => {
    const forwardedHeaders = {
      "x-forwarded-proto": "https",
      "x-forwarded-host": "video.mayday.cool",
    };
    const authCookie = await createSeleneAuthCookieValue({
      id: 2,
      username: "alice",
      role: "user",
      token_version: 1,
    });

    const loggedInPublic = await proxy(
      makeRequest("/login", {
        ...forwardedHeaders,
        cookie: `auth=${authCookie}`,
      }),
    );
    expect(loggedInPublic.status).toBe(307);
    expect(loggedInPublic.headers.get("location")).toBe("https://video.mayday.cool/");

    const expired = await proxy(
      makeRequest("/", {
        ...forwardedHeaders,
        cookie: "auth=invalid-token",
      }),
    );
    expect(expired.status).toBe(307);
    expect(expired.headers.get("location")).toBe(
      "https://video.mayday.cool/login?error=expired",
    );
    const setCookies = expired.headers.getSetCookie().join("; ");
    expect(setCookies).toContain("session=");
    expect(setCookies).toContain("auth=");

    const nonAdmin = await proxy(
      makeRequest("/admin", {
        ...forwardedHeaders,
        cookie: `auth=${authCookie}`,
      }),
    );
    expect(nonAdmin.status).toBe(307);
    expect(nonAdmin.headers.get("location")).toBe("https://video.mayday.cool/");
  });

  test("enforces admin RBAC for /admin/usage page and /api/admin/usage API", async () => {
    const userCookie = await createSeleneAuthCookieValue({
      id: 2,
      username: "alice",
      role: "user",
      token_version: 1,
    });
    const adminCookie = await createSeleneAuthCookieValue({
      id: 3,
      username: "subadmin",
      role: "admin",
      token_version: 1,
    });
    const ownerCookie = await createSeleneAuthCookieValue({
      id: 1,
      username: "owner",
      role: "owner",
      token_version: 1,
    });

    const unauthApi = await proxy(makeRequest("/api/admin/usage"));
    expect(unauthApi.status).toBe(401);
    expect((await unauthApi.json()).error).toContain("未登录");

    const userApi = await proxy(
      makeRequest("/api/admin/usage", { cookie: `auth=${userCookie}` }),
    );
    expect(userApi.status).toBe(403);
    expect((await userApi.json()).error).toContain("管理员权限");

    for (const cookie of [adminCookie, ownerCookie]) {
      const apiRes = await proxy(
        makeRequest("/api/admin/usage", { cookie: `auth=${cookie}` }),
      );
      expect(apiRes.status).toBe(200);

      const pageRes = await proxy(
        makeRequest("/admin/usage", { cookie: `auth=${cookie}` }),
      );
      expect(pageRes.status).toBe(200);
    }

    const unauthPage = await proxy(makeRequest("/admin/usage"));
    expect(unauthPage.status).toBe(307);
    expect(unauthPage.headers.get("location")).toBe(
      "http://localhost:3000/login?error=unauthenticated",
    );

    const userPage = await proxy(
      makeRequest("/admin/usage", { cookie: `auth=${userCookie}` }),
    );
    expect(userPage.status).toBe(307);
    expect(userPage.headers.get("location")).toBe("http://localhost:3000/");
  });
});
