# syntax=docker/dockerfile:1.7
# Nexcode CLI in a container. Build from the repository root:
#   docker build -f apps/cli/Dockerfile -t nexcode .
# Run against the current folder (keys via env vars — containers have no OS keychain):
#   docker run --rm -it -v "$PWD:/workspace" -v nexcode-data:/data -e ANTHROPIC_API_KEY nexcode

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
# Only the CLI and the workspace packages it bundles — no Electron/Next.js dependencies.
RUN pnpm install --frozen-lockfile --filter "nexcode..." \
 && pnpm --filter nexcode build \
 && pnpm --filter nexcode deploy --prod --legacy /out \
 && rm -rf /out/src /out/*.test.* /out/tsconfig.json /out/tsup.config.ts /out/vitest*.ts

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
LABEL org.opencontainers.image.title="Nexcode CLI" \
      org.opencontainers.image.description="Multi-provider AI coding agent for the terminal"
# Tools the agent commonly needs when working in a repository.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates curl less procps tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /out /opt/nexcode
RUN ln -s /opt/nexcode/dist/cli.js /usr/local/bin/nexcode \
 && mkdir -p /data /workspace \
 && chown node:node /data /workspace \
 && git config --system --add safe.directory '*'
USER node
# Settings and sessions persist in /data/.nexcode (mount a volume); the project is /workspace.
ENV NEXCODE_HOME=/data \
    SHELL=/bin/bash \
    NODE_ENV=production
WORKDIR /workspace
VOLUME ["/data"]
# tini runs as PID 1: it forwards signals and reaps processes started by the agent's shell tool,
# so nexcode itself gets normal signal semantics.
ENTRYPOINT ["/usr/bin/tini", "--", "nexcode"]
