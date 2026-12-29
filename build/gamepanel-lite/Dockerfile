ARG RUNTIME_BASE=registry.cn-hangzhou.aliyuncs.com/gamepanel-lite/palworld-server:v2.7.1

FROM golang:1.26-alpine AS build

ARG GOPROXY=https://goproxy.cn,direct
ARG APP_VERSION=2.3.20
ENV GOPROXY=${GOPROXY}
WORKDIR /src
COPY go.mod go.sum ./
COPY pkg/cloudbridge/go.mod pkg/cloudbridge/go.sum ./pkg/cloudbridge/
RUN go mod download
COPY cmd/ ./cmd/
COPY pkg/ ./pkg/
RUN CGO_ENABLED=0 GOOS=linux go build -tags lite -trimpath -ldflags="-s -w -X github.com/smartcat999/game-panel-cloud/pkg/config.DefaultAppVersion=${APP_VERSION}" -o /out/gamepanel-lite ./cmd/gamepanel-lite

FROM ${RUNTIME_BASE}

USER 0:0
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libcurl3t64-gnutls openjdk-25-jre-headless tini wget xfsprogs \
    && rm -rf /var/lib/apt/lists/* \
    && if [ -d /home/steam/steamcmd ]; then \
         chmod 0755 /home/steam && mv /home/steam/steamcmd /opt/steamcmd && ln -s /opt/steamcmd /home/steam/steamcmd; \
       fi \
    && mkdir -p /opt/steam-home /var/lib/gamepanel/instances /var/lib/gamepanel/lite-data \
    && chmod -R a+rX /opt/steam-home

COPY --chmod=0755 build/runtime-images/steamcmd-wrapper.sh /usr/local/bin/steamcmd
COPY --from=build /out/gamepanel-lite /usr/local/bin/gamepanel-lite

EXPOSE 8080 8082
WORKDIR /var/lib/gamepanel
HEALTHCHECK --interval=15s --timeout=5s --retries=3 --start-period=10s \
    CMD wget -qO- http://127.0.0.1:8080/livez >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/gamepanel-lite"]
