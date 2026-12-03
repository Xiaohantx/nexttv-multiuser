import { connection } from "next/server";
import { getSiteConfig } from "@/lib/db";

export async function DynamicSiteTitle() {
  await connection();
  let title = "NextTV - 影视无限";
  try {
    const cfg = getSiteConfig();
    title = cfg?.siteTitle || cfg?.siteName || "NextTV - 影视无限";
  } catch {
    title = "NextTV - 影视无限";
  }
  return <title>{title}</title>;
}
