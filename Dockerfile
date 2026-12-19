# -----------------------------------------------------------------------------
# This Dockerfile.bun is specifically configured for projects using Bun
# For npm/pnpm or yarn, refer to the Dockerfile instead
# -----------------------------------------------------------------------------

# Use Bun's official image
FROM oven/bun:1 AS base

WORKDIR /app

# Install dependencies with bun
FROM base AS deps
COPY package.json bun.lock* ./
RUN bun install --no-save --frozen-lockfile

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ARG EXTERNAL_CONSTANTS_URL=""
RUN if [ -n "$EXTERNAL_CONSTANTS_URL" ]; then bun -e 'const url = process.env.EXTERNAL_CONSTANTS_URL; const res = await fetch(url, { redirect: "follow" }); if (!res.ok) throw new Error(`Failed to download constants.js: ${res.status} ${res.statusText}`); const text = await res.text(); if (!text.includes("DEFAULT_VIDEO_SOURCES")) throw new Error("Downloaded constants.js does not look like the expected module"); await Bun.write("/app/lib/constants.js", text);'; fi

# Next.js collects completely anonymous telemetry data about general usage.
# Learn more here: https://nextjs.org/telemetry
# Uncomment the following line in case you want to disable telemetry during the build.
# ENV NEXT_TELEMETRY_DISABLED=1

RUN bun run build

ARG NEXTTV_UPSTREAM_MODE=""
ARG NEXTTV_UPSTREAM_REPO=""
ARG NEXTTV_UPSTREAM_COMMIT=""
ARG NEXTTV_UPSTREAM_TAG=""
RUN bun scripts/build-upstream-baseline.mjs

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

# Uncomment the following line in case you want to disable telemetry during runtime.
# ENV NEXT_TELEMETRY_DISABLED=1

ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME="0.0.0.0" \
    DATA_DIR="/app/data"

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --no-log-init -g nodejs nextjs && \
    mkdir -p /app/data && chown -R nextjs:nodejs /app/data

COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/.next/upstream-baseline.json ./.next/upstream-baseline.json
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

EXPOSE 3000

ENTRYPOINT ["/app/docker-entrypoint.sh"]
