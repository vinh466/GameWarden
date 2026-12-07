# Valheim dedicated server (Steam app 896660) for GameWarden, usable on its own. See README.md.
# debian:trixie-slim, digest read on 2026-12-07.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

# lib32gcc-s1 and lib32stdc++6: 32-bit SteamCMD. libatomic1, libpulse0: Valheim server libraries.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl tini procps lib32gcc-s1 lib32stdc++6 libatomic1 libpulse0 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home --shell /usr/sbin/nologin steam \
    && mkdir -p /opt/steamcmd /opt/valheim /data \
    && chown steam:steam /opt/steamcmd /opt/valheim /data

USER steam
WORKDIR /home/steam

# SteamCMD from Valve, installed at build and updated once so the first start is quicker.
# media.steampowered.com serves the same tarball as steamcdn-a.akamaihd.net, which some ISP resolvers answer with
# a loopback address (v1 harvest, SteamCMD fact 6; seen again on 2026-12-07).
RUN curl -fsSL https://media.steampowered.com/client/installer/steamcmd_linux.tar.gz \
        | tar -xz -C /opt/steamcmd \
    && /opt/steamcmd/steamcmd.sh +quit \
    && rm -rf /home/steam/Steam/logs

COPY --chmod=0755 entrypoint.sh /usr/local/bin/valheim-entrypoint
COPY --chmod=0755 healthcheck.sh /usr/local/bin/valheim-healthcheck

# /opt/valheim: server files (re-downloadable). /data: saves, passed as -savedir.
VOLUME ["/opt/valheim", "/data"]
EXPOSE 2456/udp 2457/udp 2458/udp

STOPSIGNAL SIGTERM
# The start period covers the first install and world generation.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10m --retries=3 CMD ["/usr/local/bin/valheim-healthcheck"]

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/valheim-entrypoint"]
