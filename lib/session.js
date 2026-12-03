import { cookies, headers } from "next/headers";
import { createSeleneAuthCookieValue, encrypt } from "@/lib/session-token";

export {
  encrypt,
  decrypt,
  createSeleneAuthCookieValue,
  verifySeleneAuthCookieValue,
} from "@/lib/session-token";

export const COOKIE_NAME = "session";
export const SELENE_COOKIE_NAME = "auth";

export function shouldUseSecureCookie(requestHeaders) {
  const forwardedProtocol = requestHeaders
    ?.get("x-forwarded-proto")
    ?.split(",")[0]
    .trim()
    .toLowerCase();

  return forwardedProtocol
    ? forwardedProtocol === "https"
    : process.env.NODE_ENV === "production";
}

export async function createSession(user) {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const session = await encrypt({
    authenticated: true,
    userId: user.id,
    username: user.username,
    role: user.role,
    tokenVersion: user.token_version ?? user.tokenVersion ?? 1,
    expiresAt: expiresAt.toISOString(),
  });

  const requestHeaders = await headers();

  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, session, {
    httpOnly: true,
    secure: shouldUseSecureCookie(requestHeaders),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function setSeleneAuthCookie(response, user, requestHeaders) {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const value = await createSeleneAuthCookieValue(user);
  response.cookies.set(SELENE_COOKIE_NAME, value, {
    httpOnly: false,
    secure: shouldUseSecureCookie(requestHeaders),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return response;
}

export async function deleteSession() {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
  cookieStore.delete(SELENE_COOKIE_NAME);
}
