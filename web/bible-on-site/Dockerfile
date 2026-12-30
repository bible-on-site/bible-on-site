FROM node:26.15.1-alpine AS base
# Bun ships as a standalone binary — copy the pinned release matching
# packageManager rather than installing a package manager.
COPY --from=oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 /usr/local/bin/bun /usr/local/bin/bun

# Version-only releases must not invalidate the dependency layer.
# bun.lock does not embed the manifest version, so only package.json needs
# the strip.
FROM base AS manifests
WORKDIR /app
COPY bible-on-site/package.json ./
RUN node -e 'const fs = require("node:fs"); const json = JSON.parse(fs.readFileSync("package.json")); delete json.version; fs.writeFileSync("package.json", JSON.stringify(json));'

# Install dependencies only when needed
FROM base AS deps
# might be needed if issues are arising mostly with proccess.dlopen
# RUN apk add --no-cache libc6-compat=1.2.2-r9
WORKDIR /app

# Install dependencies based on the preferred package manager
# Build context is web/, so bible-on-site is a subdirectory
COPY --from=manifests /app/package.json ./
COPY bible-on-site/bun.lock bible-on-site/bunfig.toml ./
# Install ALL dependencies (including dev like sass) needed for the build step.
# The final runner stage uses Next.js standalone output, so dev deps don't end up in production.
# Source-dependent postinstall helpers run outside this dependency-only stage.
# prebuild derives the browser catalog after the full source is copied.
RUN attempt=1; \
    while ! bun install --frozen-lockfile --prefer-offline --ignore-scripts; do \
        if [ "$attempt" -eq 3 ]; then exit 1; fi; \
        sleep "$((attempt * 5))"; \
        attempt=$((attempt + 1)); \
    done

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app/bible-on-site
COPY --from=deps /app/node_modules ./node_modules
# Copy the main app and shared dependencies (maintaining ../shared import structure)
COPY bible-on-site/ ./
COPY shared/ ../shared/

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# DB_URL is passed at build time for SSG pages that need database access
# This enables generateStaticParams to fetch data during `npm run build`
ARG DB_URL
ENV DB_URL=$DB_URL

# NEXT_PUBLIC_ENV must be set at build time: NEXT_PUBLIC_* vars are inlined by
# Next.js during `npm run build`, and statically-rendered pages bake in this
# value. Without it, isProduction() evaluates to false in the built image and
# production-only features (e.g. Google Analytics) are silently disabled even
# though the ECS task definition sets NEXT_PUBLIC_ENV at runtime. Defaults to
# production (this image is the production artifact); override via --build-arg.
ARG NEXT_PUBLIC_ENV=production
ENV NEXT_PUBLIC_ENV=$NEXT_PUBLIC_ENV

# The public Mapbox token is embedded into client bundles by Next.js at build time.
# This argument is intentionally public, so the secret build-argument rule does not apply.
# nosemgrep
# hadolint ignore=DL3064
ARG MAPBOX_PUBLIC_KEY
# hadolint ignore=DL3064
ENV NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN=$MAPBOX_PUBLIC_KEY

# Optional assets CDN origin (ASSETS_BASE_URL). Statically generated HTML
# resolves asset URLs during `bun run build`, so an ECS environment edit alone
# cannot rewrite it — the origin must be present at build time. Empty/unset
# preserves the direct S3 fallback; see docs/aws/s3-delivery-cost-2026-11-01.md.
ARG ASSETS_BASE_URL
ENV ASSETS_BASE_URL=$ASSETS_BASE_URL

# A local source deployment uses a BuildKit secret for production RDS and
# captures its own boundary before SSG. CI captures the earlier dump boundary.
RUN --mount=type=secret,id=website_database \
    set -eu; \
    : > .website-isr-checkpoint; \
    if [ -f /run/secrets/website_database ]; then \
        DB_URL="$(cat /run/secrets/website_database)"; \
        export DB_URL; \
        node scripts/website-isr-checkpoint.mjs > .website-isr-checkpoint; \
    fi; \
    bun run build

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

# Bind delivery metadata to the published archive before immutable tags exist.
LABEL io.bible-on-site.image-delivery="soci-v2"
LABEL io.bible-on-site.isr-checkpoint="v1"

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Carry the build-time assets origin as the runtime default so ISR/SSR
# re-renders and route handlers resolve the same URLs baked into static HTML.
# An ECS task-definition environment entry can still override it.
ARG ASSETS_BASE_URL
ENV ASSETS_BASE_URL=$ASSETS_BASE_URL

# Production packaging sets this before taking its DB snapshot. CD uses the
# serving image's checkpoint only after the rollout has been verified.
ARG WEBSITE_ISR_CHECKPOINT
ENV WEBSITE_ISR_CHECKPOINT=$WEBSITE_ISR_CHECKPOINT

# Install curl for ECS health checks
RUN attempt=1; \
    while ! apk add --no-cache curl~=8; do \
        if [ "$attempt" -eq 3 ]; then exit 1; fi; \
        sleep "$((attempt * 5))"; \
        attempt=$((attempt + 1)); \
    done

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
# The shared contract imports (#3710) widen turbopack.root to web/, so the
# traced app nests under standalone/bible-on-site/.
COPY --from=builder --chown=nextjs:nodejs /app/bible-on-site/.next/standalone/bible-on-site/ ./
COPY --from=builder --chown=nextjs:nodejs /app/bible-on-site/.website-isr-checkpoint ./
COPY --chown=nextjs:nodejs bible-on-site/scripts/start-server.mjs ./start-server.mjs

# Validate the traced runtime, rather than only the build-stage dependencies.
# A missing or wrong-architecture libvips must fail before an image is published.
ARG TARGETARCH
RUN node --input-type=module -e '\
    import assert from "node:assert/strict"; \
    import sharp from "sharp"; \
    assert.ok(["amd64", "arm64"].includes(process.argv[1])); \
    assert.equal(process.platform, "linux"); \
    assert.equal(process.arch, process.argv[1] === "amd64" ? "x64" : "arm64"); \
    const source = await sharp({create:{width:12,height:8,channels:3,background:{r:220,g:30,b:10}}}).jpeg().toBuffer(); \
    const resized = await sharp(source).resize({width:6}).jpeg().toBuffer(); \
    const image = await sharp(resized).metadata(); \
    assert.equal(image.format, "jpeg"); assert.equal(image.width, 6); assert.equal(image.height, 4); \
    const {data} = await sharp(resized).raw().toBuffer({resolveWithObject:true}); \
    assert.ok(data[0] > 200 && data[1] < 50 && data[2] < 30);' "$TARGETARCH"

USER 1001

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Warm the actual route bundles before a replacement is eligible for traffic.
# Keep these settings aligned with the ECS container health check.
# The first passing probe already marks the task healthy, so a short interval
# bounds time-to-healthy and lets the route-bundle warm start earlier (#2997).
# The CMD inside HEALTHCHECK is the probe command, not a container process;
# USER 1001 above already applies. Codacy's missing-user rule predates the
# upstream HEALTHCHECK exclusion, so this is a documented false positive.
# nosemgrep
HEALTHCHECK --interval=10s --timeout=10s --start-period=120s --start-interval=5s --retries=5 \
    CMD ["sh", "-c", "for route in api/health/ready api/recitation api/recitation/2; do curl -sf --max-time 3 \"http://localhost:3000/$route\" > /dev/null || exit 1; done"]

# server.js is created by next build from the standalone output
# https://nextjs.org/docs/pages/api-reference/config/next-config-js/output
CMD ["node", "start-server.mjs"]
