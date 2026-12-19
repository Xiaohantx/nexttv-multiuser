# -----------------------------------------------------------------------------
# Bun + Next.js standalone production image (low-memory)
# -----------------------------------------------------------------------------

FROM oven/bun:1 AS base

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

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
ARG NEXT_CACHE_MAX_MEMORY_SIZE=8388608
RUN if [ -n "$EXTERNAL_CONSTANTS_URL" ]; then bun -e 'const url = process.env.EXTERNAL_CONSTANTS_URL; const res = await fetch(url, { redirect: "follow" }); if (!res.ok) throw new Error(`Failed to download constants.js: ${res.status} ${res.statusText}`); const text = await res.text(); if (!text.includes("DEFAULT_VIDEO_SOURCES")) throw new Error("Downloaded constants.js does not look like the expected module"); await Bun.write("/app/lib/constants.js", text);'; fi

ARG NEXTTV_UPSTREAM_MODE=""
ARG NEXTTV_UPSTREAM_REPO=""
ARG NEXTTV_UPSTREAM_COMMIT=""
ARG NEXTTV_UPSTREAM_TAG=""
RUN bun run build

# Production image, copy all the files and run next
FROM oven/bun:1-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME="0.0.0.0" \
    DATA_DIR="/app/data" \
    NEXT_TELEMETRY_DISABLED=1 \
    MALLOC_ARENA_MAX=2

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --no-log-init -g nodejs nextjs && \
    mkdir -p /app/data && chown -R nextjs:nodejs /app/data

COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/.next/upstream-baseline.json ./.next/upstream-baseline.json
COPY --chown=nextjs:nodejs docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

# One-time Zenavo usage import CLI (runs as the existing non-root layout)
RUN mkdir -p /app/scripts /app/lib && chown -R 1001:1001 /app/scripts /app/lib
COPY --chown=1001:1001 scripts/import-zenavo-usage.mjs /app/scripts/import-zenavo-usage.mjs
COPY --from=builder --chown=1001:1001 /app/lib/db.js /app/lib/roles.js /app/lib/constants.js /app/lib/zenavo-usage.js /app/lib/
COPY --from=builder --chown=1001:1001 /app/jsconfig.json /app/jsconfig.json

EXPOSE 3000

ENTRYPOINT ["/app/docker-entrypoint.sh"]
