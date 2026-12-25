# GamePanel Cloud — Unified x86_64 Base Runtime Image (gamepanel/runtime:latest)
# Includes:
# - Debian GNU/Linux x86_64 glibc + libstdc++6 + lib32gcc-s1 + curl + jq + tar + unzip + procps
# - Debian Official OpenJDK 25 JRE (/opt/java/openjdk)
# - SteamCMD & Steam SDK (sdk32/steamclient.so & sdk64/steamclient.so) + rcon-cli
# - Unified /usr/local/bin/gamepanel-entrypoint.sh executing game packages mounted in /data

FROM registry.cn-hangzhou.aliyuncs.com/gamepanel-lite/palworld-server:v2.7.1

USER 0:0

# Setup PATH and symlinks for java, dotnet, steamcmd, steamclient.so, and console helpers
ENV JAVA_HOME=/opt/java/openjdk \
    DOTNET_ROOT=/opt/dotnet \
    STEAMCMDDIR=/opt/steamcmd \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PATH="/opt/java/openjdk/bin:/opt/dotnet:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    HOME=/data

ARG DOTNET_INSTALL_URL=https://dot.net/v1/dotnet-install.sh
ARG DOTNET_INSTALL_SHA256=""

RUN apt-get update \
    && apt-get install -y --no-install-recommends tini libcurl3t64-gnutls libfluidsynth3 libatomic1 lib32z1 libicu-dev xvfb libxi6 libxcursor1 libxrandr2 \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL "${DOTNET_INSTALL_URL}" -o /tmp/dotnet-install.sh \
    && if [ -n "${DOTNET_INSTALL_SHA256}" ]; then printf '%s  /tmp/dotnet-install.sh\n' "${DOTNET_INSTALL_SHA256}" | sha256sum -c -; fi \
    && bash -n /tmp/dotnet-install.sh \
    && chmod +x /tmp/dotnet-install.sh \
    && mkdir -p /opt/dotnet \
    && /tmp/dotnet-install.sh --channel 8.0 --runtime dotnet --install-dir /opt/dotnet \
    && /tmp/dotnet-install.sh --channel 10.0 --runtime dotnet --install-dir /opt/dotnet \
    && rm -f /tmp/dotnet-install.sh \
    && /opt/dotnet/dotnet --list-runtimes \
    && chmod 0755 /home/steam \
    && mv /home/steam/steamcmd /opt/steamcmd \
    && ln -s /opt/steamcmd /home/steam/steamcmd \
    && mkdir -p /opt/steam-home \
    && env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy HOME=/opt/steam-home /opt/steamcmd/steamcmd.sh +login anonymous +app_info_update 1 +quit \
    && chmod -R a+rX /opt/steamcmd /opt/steam-home \
    && ln -sf /opt/dotnet/dotnet /usr/local/bin/dotnet \
    && mkdir -p /root/.steam/sdk32 /root/.steam/sdk64 /data/.steam/sdk32 /data/.steam/sdk64 \
    && ln -sf /opt/steamcmd/linux32/steamclient.so /root/.steam/sdk32/steamclient.so \
    && ln -sf /opt/steamcmd/linux64/steamclient.so /root/.steam/sdk64/steamclient.so \
    && ln -sf /opt/steamcmd/linux32/steamclient.so /data/.steam/sdk32/steamclient.so \
    && ln -sf /opt/steamcmd/linux64/steamclient.so /data/.steam/sdk64/steamclient.so \
    && printf '#!/bin/sh\nprintf "%%s\\n" "$*" > /proc/1/fd/0\n' > /usr/local/bin/mc-send-to-console \
    && chmod 0755 /usr/local/bin/mc-send-to-console

# Install OpenJDK 25 JRE from official Debian repositories after SteamCMD init so JRE updates preserve SteamCMD layer cache
RUN apt-get update \
    && apt-get install -y --no-install-recommends openjdk-25-jre-headless \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /opt/java/openjdk \
    && mkdir -p /opt/java \
    && ln -sfn /usr/lib/jvm/java-25-openjdk-amd64 /opt/java/openjdk \
    && ln -sf /opt/java/openjdk/bin/java /usr/local/bin/java

COPY --chmod=0755 steamcmd-wrapper.sh /usr/local/bin/steamcmd
COPY --chmod=0755 dst-send-to-console.sh /usr/local/bin/dst-send-to-console
COPY --chmod=0755 tml-send-to-console.sh /usr/local/bin/tml-send-to-console
COPY --chmod=0755 7dtd-send-to-console.py /usr/local/bin/7dtd-send-to-console
COPY --chmod=0755 palworld-send-to-console.py /usr/local/bin/palworld-send-to-console
COPY --chmod=0755 entrypoint.sh /usr/local/bin/gamepanel-entrypoint.sh

WORKDIR /data
HEALTHCHECK NONE
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/gamepanel-entrypoint.sh"]
CMD []
