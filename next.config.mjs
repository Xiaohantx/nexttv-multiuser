import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_CACHE_MAX_MEMORY_SIZE = 8 * 1024 * 1024;

export function resolveCacheMaxMemorySize(raw = process.env.NEXT_CACHE_MAX_MEMORY_SIZE) {
  if (typeof raw !== "string") return DEFAULT_CACHE_MAX_MEMORY_SIZE;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_CACHE_MAX_MEMORY_SIZE;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return DEFAULT_CACHE_MAX_MEMORY_SIZE;
  return parsed;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  reactCompiler: true,
  cacheComponents: true,
  partialPrefetching: true,
  output: "standalone",
  poweredByHeader: false,
  cacheMaxMemorySize: resolveCacheMaxMemorySize(),
  serverExternalPackages: ["bun:sqlite", "nodemailer"],
  experimental: {
    agentUpgrade: "security",
  },
  // 明确指定 Turbopack 的工作区根目录，避免被父目录的 lockfile 误导
  turbopack: {
    root: __dirname, // 使用绝对路径指向项目根目录
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.doubanio.com",
      },
      {
        protocol: "https",
        hostname: "tncache1-f1.v3mh.com",
      },
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
};

export default nextConfig;
