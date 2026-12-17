# GameWarden Core: API, panel and built-in adapters. Build context: repository root.
# node:26-trixie-slim, digest read on 2026-12-17 (ADR-0012).

FROM node:26-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS panel-build

RUN npm i -g pnpm@12.29.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json pnpm-lock.yaml ./
COPY apps/core/package.json apps/core/package.json
COPY apps/panel/package.json apps/panel/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN pnpm install --frozen-lockfile --filter @gamewarden/panel...

COPY apps/panel apps/panel
COPY packages/contracts/src packages/contracts/src
RUN pnpm --filter @gamewarden/panel build

FROM node:26-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818

RUN apt-get update \
    && apt-get install -y --no-install-recommends tini \
    && rm -rf /var/lib/apt/lists/* \
    && npm i -g pnpm@12.29.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/core/package.json apps/core/package.json
COPY apps/panel/package.json apps/panel/package.json
COPY packages/contracts/package.json packages/contracts/package.json
# The workspace symlink keeps @gamewarden/contracts outside node_modules, where Node strips its types.
RUN pnpm install --frozen-lockfile --prod --filter @gamewarden/core...

COPY apps/core/src apps/core/src
COPY apps/core/bin apps/core/bin
COPY packages/contracts/src packages/contracts/src
COPY packages/contracts/generated packages/contracts/generated
COPY --from=panel-build /app/apps/panel/dist apps/panel/dist
COPY adapters adapters

RUN chmod 0755 /app/apps/core/bin/gw \
    && ln -s /app/apps/core/bin/gw /usr/local/bin/gw \
    && mkdir -p /data \
    && chown node:node /data

USER node
ENV GW_ADAPTERS_DIR=/app/adapters

# Set by the release workflow; the defaults are for local builds.
ARG GW_VERSION=0.0.0-dev
ARG GW_REVISION=unknown
ARG GW_CREATED=unknown

ENV GW_VERSION=${GW_VERSION}
ENV GW_REVISION=${GW_REVISION}

LABEL org.opencontainers.image.title="GameWarden Core" \
      org.opencontainers.image.description="GameWarden Core: API, panel and built-in game adapters" \
      org.opencontainers.image.source="https://github.com/vinh466/GameWarden" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${GW_VERSION}" \
      org.opencontainers.image.revision="${GW_REVISION}" \
      org.opencontainers.image.created="${GW_CREATED}"

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node","/app/apps/core/src/healthcheck.ts"]
ENTRYPOINT ["tini","--"]
CMD ["node","/app/apps/core/src/main.ts"]
STOPSIGNAL SIGTERM
