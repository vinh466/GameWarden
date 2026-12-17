# Fake game server for GameWarden tests. See README.md.
# debian:trixie-slim, digest read on 2026-12-07.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

RUN apt-get update \
    && apt-get install -y --no-install-recommends tini \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home --shell /usr/sbin/nologin game \
    && mkdir -p /data \
    && chown game:game /data

LABEL io.github.vinh466.gamewarden.contract="1"

COPY --chmod=0755 fake-game.sh /usr/local/bin/fake-game
COPY --chmod=0755 gw-update-check gw-players gw-announce /usr/local/bin/

USER game
WORKDIR /home/game
VOLUME ["/data"]

STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
    CMD test -f /tmp/fake-game.ready || exit 1

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/fake-game"]
