# syntax=docker/dockerfile:1.7
# Self-hosted Nexcode website (Next.js standalone server). Build from the repository root:
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_SITE_URL=https://nexcode.example \
#     --build-arg NEXCODE_GITHUB_REPO=owner/name -t nexcode-web .
#   docker run --rm -p 3000:3000 -e NEXCODE_GITHUB_REPO=owner/name -e REVALIDATE_SECRET=... nexcode-web

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
# NEXT_PUBLIC_SITE_URL is inlined at build time; NEXCODE_GITHUB_REPO is used for the pages
# prerendered during the build (they are then refreshed at runtime via ISR).
ARG NEXT_PUBLIC_SITE_URL
ARG NEXCODE_GITHUB_REPO
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXCODE_GITHUB_REPO=${NEXCODE_GITHUB_REPO} \
    NEXCODE_STANDALONE=1 \
    NEXT_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile --filter "@nexcode/web..." \
 && pnpm --filter @nexcode/web build

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
LABEL org.opencontainers.image.title="Nexcode website"
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
