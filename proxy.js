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
    return NextResponse.redirect(new URL("/", request.url));
  }

  if (!isPublicPage) {
    if (!hasAnyAuthCookie) {
      const url = new URL("/login", request.url);
      url.searchParams.set("error", "unauthenticated");
      return NextResponse.redirect(url);
    }

    if (!hasUserSession) {
      const response = NextResponse.redirect(
        new URL("/login?error=expired", request.url),
      );
      response.cookies.delete("session");
      response.cookies.delete("auth");
      return response;
    }

    if (
      (pathname === "/admin" || pathname.startsWith("/admin/")) &&
      !isAdminRole(session.role)
    ) {
      return NextResponse.redirect(new URL("/", request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next(?:/|$)|logo\\.png$|favicon\\.ico$|sitemap\\.xml$|robots\\.txt$).*)",
  ],
};
