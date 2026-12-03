import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { decrypt, verifySeleneAuthCookieValue } from "@/lib/session-token";
import { findUserById } from "@/lib/db";
import { isAdminRole } from "@/lib/roles";

export async function getCurrentUser() {
  try {
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get("session")?.value;
    let payload = sessionToken ? await decrypt(sessionToken) : null;

    if (!payload?.userId) {
      const authCookie = cookieStore.get("auth")?.value;
      payload = authCookie ? await verifySeleneAuthCookieValue(authCookie) : null;
    }

    if (!payload?.userId) return null;

    const user = findUserById(payload.userId);
    if (!user || user.disabled) return null;
    if (Number(user.token_version) !== Number(payload.tokenVersion)) {
      return null;
    }

    return {
      id: user.id,
      username: user.username,
      email: user.email || null,
      emailVerified: Boolean(user.email_verified),
      role: user.role,
      tokenVersion: user.token_version,
      createdAt: user.created_at,
    };
  } catch {
    return null;
  }
}

export async function requireAuth() {
  const user = await getCurrentUser();
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "未登录或登录已过期" },
        { status: 401 },
      ),
    };
  }
  return { user };
}

export async function requireAdmin() {
  const auth = await requireAuth();
  if (auth.errorResponse) return auth;
  if (!isAdminRole(auth.user.role)) {
    return {
      errorResponse: NextResponse.json(
        { error: "需要管理员权限" },
        { status: 403 },
      ),
    };
  }
  return auth;
}
