import { SignJWT, jwtVerify } from "jose";

const SELENE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SELENE_FUTURE_SKEW_MS = 5 * 60 * 1000;

function getRawSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret?.trim()) {
    throw new Error("SESSION_SECRET 未配置");
  }
  return secret;
}

function getSessionKey() {
  return new TextEncoder().encode(getRawSecret());
}

async function signHmacHex(message) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(getRawSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(message),
  );
  return Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length === 0 || a.length !== b.length) return false;
  const encoder = new TextEncoder();
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function buildSeleneSignatureInput({ userId, username, role, tokenVersion, timestamp }) {
  return `${userId}:${username}:${role}:${tokenVersion}:${timestamp}`;
}

export async function encrypt(payload) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getSessionKey());
}

export async function decrypt(token) {
  try {
    const { payload } = await jwtVerify(token, getSessionKey(), {
      algorithms: ["HS256"],
    });
    return payload;
  } catch {
    return null;
  }
}

export async function createSeleneAuthCookieValue(user) {
  const userId = Number(user?.id);
  const username = String(user?.username || "");
  const role = String(user?.role || "user");
  const tokenVersion = Number(user?.token_version ?? user?.tokenVersion ?? 1);
  const timestamp = Date.now();
  const signature = await signHmacHex(
    buildSeleneSignatureInput({ userId, username, role, tokenVersion, timestamp }),
  );
  return encodeURIComponent(
    JSON.stringify({
      role,
      username,
      userId,
      tokenVersion,
      timestamp,
      signature,
    }),
  );
}

export async function verifySeleneAuthCookieValue(rawValue) {
  if (!rawValue || typeof rawValue !== "string") return null;
  try {
    let decoded = rawValue.trim();
    for (let i = 0; i < 2; i += 1) {
      if (decoded.startsWith("{")) break;
      if (decoded.includes("%")) {
        decoded = decodeURIComponent(decoded);
      }
    }
    if (!decoded.startsWith("{") && decoded.includes("%")) {
      decoded = decodeURIComponent(decoded);
    }

    const data = JSON.parse(decoded);
    if (!data || typeof data !== "object") return null;

    const userId = Number(data.userId);
    const username = typeof data.username === "string" ? data.username : "";
    const role = typeof data.role === "string" ? data.role : "";
    const tokenVersion = Number(data.tokenVersion);
    const timestamp = Number(data.timestamp);
    const signature = typeof data.signature === "string" ? data.signature : "";

    if (
      !Number.isInteger(userId) ||
      userId <= 0 ||
      !username ||
      !role ||
      !Number.isFinite(tokenVersion) ||
      !Number.isFinite(timestamp) ||
      !signature
    ) {
      return null;
    }

    const ageMs = Date.now() - timestamp;
    if (ageMs < -SELENE_FUTURE_SKEW_MS || ageMs > SELENE_MAX_AGE_MS) {
      return null;
    }

    const expected = await signHmacHex(
      buildSeleneSignatureInput({ userId, username, role, tokenVersion, timestamp }),
    );
    if (!constantTimeEqualHex(signature, expected)) {
      return null;
    }

    return {
      authenticated: true,
      userId,
      username,
      role,
      tokenVersion,
    };
  } catch {
    return null;
  }
}
