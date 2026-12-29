# syntax=docker/dockerfile:1.7
# alchemy.titan.tf image (alchemy-platform:<sha7>). Built by .github/workflows/titan-image.yml on a GitHub-hosted
# runner, then loaded on the titan.tf box (PREBUILT=1 ship.sh). Kept in step with the ops copy (Infra alchemy-ops/deploy/Dockerfile).
# Alchemy Game Cloud control plane (API + web + docs) in ONE image.
# Build context: /etc/dokploy/alchemy/src (a plain export of Alchemy-OSS/alchemy).
# See /etc/dokploy/alchemy/README.md.
#
# The API runs from source (`bun run src/index.ts`), exactly like the repo's
# own production supervisor does, because the provisioner drivers start the
# agent and the alchemy CLI from the checkout. Web and docs are `next build`
# outputs served with `next start`.
#
# NEXT_PUBLIC_* values are inlined by `next build`: a different host name
# means a rebuild.
# Base images: same tags + digests as the hype stack on this host.

FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS deps
COPY --from=oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b /usr/local/bin/bun /usr/local/bin/bun
# Fixed uid/gid so the data volume and secrets can be owned by it.
RUN addgroup -g 10001 -S alchemy && adduser -u 10001 -S -G alchemy -h /home/alchemy -s /sbin/nologin alchemy \
 && apk add --no-cache bzip2 git openssh-client tini \
 && mkdir -p /app /data/home /data/tmp /data/local && chown -R alchemy:alchemy /app /data
USER alchemy
WORKDIR /app
ENV HOME=/home/alchemy \
    NEXT_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1
# Deps first (Eng 5, 14 Dec 2026): only the files bun install reads come in before the install, so the
# 2.7 GB install layer stays cached and keeps the same id while bun.lock and the package.json files stay
# the same. List every workspace (apps/*, packages/*): a new one must be added here too.
COPY --chown=alchemy:alchemy package.json bun.lock bunfig.toml ./
COPY --chown=alchemy:alchemy patches ./patches
COPY --chown=alchemy:alchemy apps/agent/package.json ./apps/agent/
COPY --chown=alchemy:alchemy apps/extension/package.json ./apps/extension/
COPY --chown=alchemy:alchemy apps/fumadocs/package.json ./apps/fumadocs/
COPY --chown=alchemy:alchemy apps/native/package.json apps/native/bunfig.toml ./apps/native/
COPY --chown=alchemy:alchemy apps/server/package.json apps/server/bunfig.toml ./apps/server/
COPY --chown=alchemy:alchemy apps/waker/package.json ./apps/waker/
COPY --chown=alchemy:alchemy apps/web/package.json apps/web/bunfig.toml ./apps/web/
COPY --chown=alchemy:alchemy packages/auth/package.json ./packages/auth/
COPY --chown=alchemy:alchemy packages/config/package.json ./packages/config/
COPY --chown=alchemy:alchemy packages/db/package.json ./packages/db/
COPY --chown=alchemy:alchemy packages/e2e/package.json ./packages/e2e/
COPY --chown=alchemy:alchemy packages/email/package.json ./packages/email/
COPY --chown=alchemy:alchemy packages/infra/package.json ./packages/infra/
COPY --chown=alchemy:alchemy packages/mcp/package.json ./packages/mcp/
COPY --chown=alchemy:alchemy packages/sdk/package.json ./packages/sdk/
COPY --chown=alchemy:alchemy packages/shared/package.json ./packages/shared/
COPY --chown=alchemy:alchemy packages/ui/package.json ./packages/ui/
# Only the workspaces the control plane needs (no native app, extension, e2e).
# --ignore-scripts skips the root postinstall (env types for every app); the
# three that matter are generated below.
RUN bun install --frozen-lockfile --ignore-scripts \
      --filter server --filter web --filter fumadocs \
      --filter '@alchemy/agent' --filter '@alchemy/waker' --filter '@alchemy/infra' \
      --filter '@alchemy/auth' --filter '@alchemy/db' --filter '@alchemy/shared' \
      --filter '@alchemy/ui' --filter '@alchemy/config' --filter '@alchemy/email' \
 && rm -rf /home/alchemy/.bun/install/cache
# The rest of the source, after the install.
COPY --chown=alchemy:alchemy . .
# Mount point of the request-log volume (development mode writes .evlog here).
RUN mkdir -p apps/server/.evlog
RUN cd apps/server && bun run env:generate \
 && bun x varlock codegen --path ../../packages/db/ \
 && cd ../web && bun run env:generate

FROM deps AS platform
ARG NEXT_PUBLIC_SERVER_URL
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_DOCS_URL
ARG NODE_HEAP_MB=1200
# webpack keeps the build inside the Node heap limit; Turbopack needs more RAM
# than this host can spare next to the live sites.
ARG NEXT_BUILD_FLAGS=--webpack
# Search engines (10 Dec 2026, SEO Wave 0, asked by Engineer): "1" lets `next build` write an
# open robots.txt, a sitemap and no noindex tag for web and docs. The live hosts are public, so
# the default is on. For a preview host pass --build-arg NEXT_PUBLIC_SITE_INDEXING=0 and
# --build-arg NEXT_PUBLIC_DOCS_INDEXING=0.
ARG NEXT_PUBLIC_SITE_INDEXING=1
ARG NEXT_PUBLIC_DOCS_INDEXING=1
ENV NEXT_PUBLIC_SERVER_URL=${NEXT_PUBLIC_SERVER_URL} \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_DOCS_URL=${NEXT_PUBLIC_DOCS_URL} \
    NEXT_PUBLIC_SITE_INDEXING=${NEXT_PUBLIC_SITE_INDEXING} \
    NEXT_PUBLIC_DOCS_INDEXING=${NEXT_PUBLIC_DOCS_INDEXING}
# This host is small and shared: the image build skips Next's own type check
# (the repo's `check-types` covers it) and uses one build worker. Build-time
# only; nothing else in the source is changed.
COPY --chown=alchemy:alchemy <<'EOF' /tmp/light-build.mjs
import { readFileSync, writeFileSync } from "node:fs";
const add = "\n\ttypescript: { ignoreBuildErrors: true },\n\texperimental: { cpus: 1 },";
for (const [file, anchor] of [
	["apps/web/next.config.ts", "typedRoutes: true,"],
	["apps/fumadocs/next.config.mjs", "reactStrictMode: true,"],
]) {
	const source = readFileSync(file, "utf8");
	if (!source.includes(anchor)) {
		throw new Error(`${file}: anchor "${anchor}" not found`);
	}
	writeFileSync(file, source.replace(anchor, anchor + add));
}
EOF
RUN node /tmp/light-build.mjs
# Legal pages (/legal/terms, privacy, refunds, acceptable-use) are static pages: `next build`
# reads these four values, and as ENV they also reach the web app and the API at run time.
# Unset, the pages print {{NAME}} and a "Template" banner. Values (7 Dec 2026, asked by CEO for
# the owner): the company facts of packages/shared/src/company.ts and of ryuhq.com's legal pages;
# the date is the day the filled pages went live. Change them here, then rebuild.
ARG LEGAL_COMPANY_NAME="A Major Pte. Ltd."
ARG LEGAL_JURISDICTION="Singapore"
ARG LEGAL_CONTACT_EMAIL="contact@amajor.ai"
ARG LEGAL_EFFECTIVE_DATE="7 December 2026"
ENV LEGAL_COMPANY_NAME="${LEGAL_COMPANY_NAME}"     LEGAL_JURISDICTION="${LEGAL_JURISDICTION}"     LEGAL_CONTACT_EMAIL="${LEGAL_CONTACT_EMAIL}"     LEGAL_EFFECTIVE_DATE="${LEGAL_EFFECTIVE_DATE}"
# Build id served at /version.json (12 Dec 2026, asked by Engineer 5): apps/web/next.config.ts
# keeps the first 12 characters of PLATFORM_RELEASE. Unset, it falls back to a random id per build
# (the source export has no .git). build.sh and az-build.sh pass the commit.
ARG PLATFORM_RELEASE=
ENV PLATFORM_RELEASE=${PLATFORM_RELEASE}
RUN test -n "$NEXT_PUBLIC_SERVER_URL" && test -n "$NEXT_PUBLIC_SITE_URL" && test -n "$NEXT_PUBLIC_DOCS_URL" \
 && cd apps/web \
 && NODE_ENV=production NODE_OPTIONS=--max-old-space-size=${NODE_HEAP_MB} bun run build ${NEXT_BUILD_FLAGS} \
 && rm -rf .next/cache
# In a full install the docs app finds the varlock CLI at the repo root. The
# filtered install above leaves the root out, so link the copy that web uses.
RUN mkdir -p node_modules/.bin \
 && ln -s "$(readlink -f apps/web/node_modules/varlock)" node_modules/varlock \
 && ln -s ../varlock/bin/cli.js node_modules/.bin/varlock
# Same gap for zod (4 Dec 2026): apps/fumadocs/src/lib/source.ts imports it since
# PR #8, but the docs app's package.json does not list it. A full install finds
# the root copy; the filtered one has none. Drop this once the repo lists zod
# in apps/fumadocs/package.json.
RUN [ -e apps/fumadocs/node_modules/zod ] || ln -s "$(readlink -f apps/web/node_modules/zod)" node_modules/zod
# The docs build runs a main process plus one page worker, each with this heap
# cap. At 1800 the pair outgrew the box once the docs reached 273 pages
# (29 Nov 2026), so the docs get a smaller cap of their own. Declared here so
# a change does not invalidate the cached web build above.
# 4 Dec 2026: with the 169 OpenAPI pages of PR #8 (878 pages) the docs compile no
# longer fits on this host: heap exhausted at 1000, and at 1500 the builder hit its
# own 2400 MB cap (RAM plus swap). 2ea4700 was built on another box with
# --build-arg DOCS_HEAP_MB=4096 and loaded here (PREBUILT=1 ship.sh, see README).
ARG DOCS_HEAP_MB=1500
RUN cd apps/fumadocs \
 && NODE_ENV=production NODE_OPTIONS=--max-old-space-size=${DOCS_HEAP_MB} bun run build ${NEXT_BUILD_FLAGS} \
 && rm -rf .next/cache
STOPSIGNAL SIGTERM
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["bun", "--version"]

# pcbuilt (10 Dec 2026): web and docs were already built on the ops PC (pcbuild/pcbuild.sh,
# same Node 24.22.1, same NEXT_PUBLIC and LEGAL values, webpack) and their .next folders
# were added to src before this build, so COPY in "deps" brings them in. This host only runs
# the Linux bun install. Used since build-1 is gone and the host lacks RAM for next build.
# build: ./run-build.sh pcbuilt, then tag alchemy-platform:<sha>-pcbuilt as alchemy-platform:<sha>.
FROM deps AS pcbuilt
ARG NEXT_PUBLIC_SERVER_URL
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_DOCS_URL
# Must match what the .next folders were built with (pcbuild.sh sets both to 1).
ARG NEXT_PUBLIC_SITE_INDEXING=1
ARG NEXT_PUBLIC_DOCS_INDEXING=1
ENV NEXT_PUBLIC_SERVER_URL=${NEXT_PUBLIC_SERVER_URL} \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_DOCS_URL=${NEXT_PUBLIC_DOCS_URL} \
    NEXT_PUBLIC_SITE_INDEXING=${NEXT_PUBLIC_SITE_INDEXING} \
    NEXT_PUBLIC_DOCS_INDEXING=${NEXT_PUBLIC_DOCS_INDEXING} \
    LEGAL_COMPANY_NAME="A Major Pte. Ltd." LEGAL_JURISDICTION="Singapore" \
    LEGAL_CONTACT_EMAIL="contact@amajor.ai" LEGAL_EFFECTIVE_DATE="7 December 2026"
RUN test -f apps/web/.next/BUILD_ID && test -f apps/fumadocs/.next/BUILD_ID \
 && mkdir -p node_modules/.bin \
 && { [ -e node_modules/varlock ] || ln -s "$(readlink -f apps/web/node_modules/varlock)" node_modules/varlock; } \
 && { [ -e node_modules/.bin/varlock ] || ln -s ../varlock/bin/cli.js node_modules/.bin/varlock; } \
 && { [ -e apps/fumadocs/node_modules/zod ] || [ -e node_modules/zod ] || ln -s "$(readlink -f apps/web/node_modules/zod)" node_modules/zod; }
STOPSIGNAL SIGTERM
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["bun", "--version"]
