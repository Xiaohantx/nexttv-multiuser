import { NextResponse } from "next/server";
import { decrypt, verifySeleneAuthCookieValue } from "@/lib/session-token";
import { isAdminRole } from "@/lib/roles";

const publicPageRoutes = ["/login", "/register", "/forgot-password"];
const publicApiRoutes = new Set([
  "/api/health",
  "/api/login",
  "/api/logout",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/logout",
  "/api/auth/send-code",
  "/api/auth/reset-password",
  "/api/site/public",
]);
const publicAssets = ["/logo.png", "/favicon.ico", "/sitemap.xml", "/robots.txt"];

function firstForwardedValue(value) {
  if (typeof value !== "string") return "";
  return value.split(",")[0].trim();
}

function normalizeForwardedProto(value) {
  const proto = firstForwardedValue(value).toLowerCase();
  return proto === "http" || proto === "https" ? proto : null;
}

const FORWARDED_HOST_PATTERN =
  /^(?:(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/;

function normalizeForwardedHost(value) {
  const host = firstForwardedValue(value).toLowerCase();
  if (!host || host.length > 255) return null;
  if (!FORWARDED_HOST_PATTERN.test(host)) return null;
  try {
    const parsed = new URL(`http://${host}`);
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    if (parsed.host !== host.replace(/:80$/, "")) return null;
    return parsed.host;
  } catch {
    return null;
  }
}

export function buildPublicRedirectUrl(request, pathname, searchParams = {}) {
  const forwardedProto = normalizeForwardedProto(
    request.headers.get("x-forwarded-proto"),
  );
  const forwardedHost = normalizeForwardedHost(
    request.headers.get("x-forwarded-host"),
  );

  const url =
    forwardedProto && forwardedHost
      ? new URL(`${forwardedProto}://${forwardedHost}`)
      : new URL(request.url);

  url.pathname = pathname;
  url.search = "";
  url.hash = "";
  for (const [key, value] of Object.entries(searchParams)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

async function resolveRequestSession(request) {
  const sessionCookie = request.cookies.get("session")?.value;
  if (sessionCookie) {
    const decoded = await decrypt(sessionCookie);
    if (decoded?.userId) return decoded;
  }
  const authCookie = request.cookies.get("auth")?.value;
  if (authCookie) {
    const decoded = await verifySeleneAuthCookieValue(authCookie);
    if (decoded?.userId) return decoded;
  }
  return null;
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;

  if (
    pathname === "/_next" ||
    pathname.startsWith("/_next/") ||
    publicAssets.includes(pathname)
  ) {
    return NextResponse.next();
  }

  if (publicApiRoutes.has(pathname)) {
    return NextResponse.next();
  }

  if (!process.env.SESSION_SECRET?.trim()) {
    return NextResponse.json(
      { error: "会话配置错误：未设置 SESSION_SECRET" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  const hasAnyAuthCookie = Boolean(
    request.cookies.get("session")?.value || request.cookies.get("auth")?.value,
  );
  const isApiRoute = pathname === "/api" || pathname.startsWith("/api/");
  const isPublicPage = publicPageRoutes.includes(pathname);
  const session = await resolveRequestSession(request);
  const hasUserSession = Boolean(session?.userId);

  if (isApiRoute) {
    if (!hasUserSession) {
      return NextResponse.json(
        { error: "未登录或登录已过期" },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (
      (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) &&
      !isAdminRole(session.role)
    ) {
      return NextResponse.json(
        { error: "需要管理员权限" },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    return NextResponse.next();
  }

  if (isPublicPage && hasUserSession) {
    return NextResponse.redirect(buildPublicRedirectUrl(request, "/"));
  }

  if (!isPublicPage) {
    if (!hasAnyAuthCookie) {
      return NextResponse.redirect(
        buildPublicRedirectUrl(request, "/login", {
          error: "unauthenticated",
        }),
      );
    }

    if (!hasUserSession) {
      const response = NextResponse.redirect(
        buildPublicRedirectUrl(request, "/login", { error: "expired" }),
      );
      response.cookies.delete("session");
      response.cookies.delete("auth");
      return response;
    }

    if (
      (pathname === "/admin" || pathname.startsWith("/admin/")) &&
      !isAdminRole(session.role)
    ) {
      return NextResponse.redirect(buildPublicRedirectUrl(request, "/"));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next(?:/|$)|logo\\.png$|favicon\\.ico$|sitemap\\.xml$|robots\\.txt$).*)",
  ],
};
