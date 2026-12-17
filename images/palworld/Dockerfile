# Palworld dedicated server (Steam app 2394010) for GameWarden, usable on its own. See README.md.
# debian:trixie-slim, digest read on 2026-12-07.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

# lib32gcc-s1 and lib32stdc++6: 32-bit SteamCMD, downloaded at start (Q-010 option b), not in the image.
# xdg-user-dirs: the server calls xdg-user-dir at start and logs "not found" without it.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl tini procps lib32gcc-s1 lib32stdc++6 xdg-user-dirs \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home --shell /usr/sbin/nologin steam \
    && mkdir -p /opt/palworld /data \
    && chown steam:steam /opt/palworld /data

USER steam
WORKDIR /home/steam

COPY --chmod=0755 entrypoint.sh /usr/local/bin/palworld-entrypoint
COPY --chmod=0755 healthcheck.sh /usr/local/bin/palworld-healthcheck
COPY --chmod=0755 gw-update-check gw-players gw-announce /usr/local/bin/

# Set by the release workflow; the defaults are for local builds. Declared after the RUN and COPY layers so a new
# revision or creation time does not invalidate them.
ARG IMAGE_VERSION=dev
ARG IMAGE_REVISION=unknown
ARG IMAGE_CREATED=unknown
# The game build the image was last walked through with (S6 note). "Tested with", not "contains".
ARG TESTED_BUILD=27199143

LABEL org.opencontainers.image.title="GameWarden Palworld server" \
      org.opencontainers.image.description="Palworld dedicated server (Steam app 2394010); SteamCMD and the game are downloaded at start" \
      org.opencontainers.image.source="https://github.com/vinh466/GameWarden" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${IMAGE_VERSION}" \
      org.opencontainers.image.revision="${IMAGE_REVISION}" \
      org.opencontainers.image.created="${IMAGE_CREATED}" \
      io.github.vinh466.gamewarden.game.tested-build="${TESTED_BUILD}" \
      io.github.vinh466.gamewarden.contract="1"

# /opt/palworld: SteamCMD and server files (re-downloadable). /data: saves and config (Pal/Saved links here).
VOLUME ["/opt/palworld", "/data"]
# Game port only. The REST API (8212/tcp) stays inside the container; see README.md.
EXPOSE 8211/udp

STOPSIGNAL SIGTERM
# The start period covers the SteamCMD download and the first install.
HEALTHCHECK --interval=15s --timeout=5s --start-period=15m --retries=3 CMD ["/usr/local/bin/palworld-healthcheck"]

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/palworld-entrypoint"]
