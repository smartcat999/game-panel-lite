import { spawn } from "node:child_process";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LISTEN_HOST = process.env.HOSTNAME || "0.0.0.0";
const LISTEN_PORT = Number(process.env.PORT || 3000);
const INTERNAL_HOST = "127.0.0.1";
const INTERNAL_PORT =
  Number(process.env.INTERNAL_NEXT_PORT || (LISTEN_PORT === 3001 ? 3002 : 3001));
const APISERVER_URL = new URL(
  process.env.GAMEPANEL_APISERVER_URL || "http://apiserver:8080",
);
const NODE_AGENT_URL = new URL(
  process.env.GAMEPANEL_NODE_AGENT_URL || "http://node-agent:8082",
);
const S3_URL = new URL(
  process.env.GAMEPANEL_S3_URL || "http://seaweedfs:8333",
);
const S3_BUCKET = (process.env.GP_S3_BUCKET || "gamepanel-backups").replace(/^\/+|\/+$/g, "");
const TRUST_PROXY = process.env.TRUST_PROXY === "true" || process.env.TRUST_PROXY === "1";
const INTERNAL_URL = new URL(`http://${INTERNAL_HOST}:${INTERNAL_PORT}`);

function isNodeAgentFileTicket(pathname, forwardPath = "") {
  if (!pathname.endsWith("/files")) return false;
  const qIdx = forwardPath.indexOf("?");
  if (qIdx < 0) return false;
  return new URLSearchParams(forwardPath.slice(qIdx + 1)).has("ticket");
}

function hasDotDotSegment(p) {
  return p.split("/").some((seg) => seg === "..");
}

export function sanitizeProxyUrl(rawUrl) {
  const input = typeof rawUrl === "string" && rawUrl.length > 0 ? rawUrl : "/";
  const qIdx = input.indexOf("?");
  const rawPath = qIdx >= 0 ? input.slice(0, qIdx) : input;
  const rawQuery = qIdx >= 0 ? input.slice(qIdx) : "";

  if (!rawPath.startsWith("/")) return null;
  if (/[\x00-\x1f\x7f\\]/.test(rawPath)) return null;
  if (/%2f|%5c/i.test(rawPath)) return null;
  if (hasDotDotSegment(rawPath)) return null;

  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (/[\x00-\x1f\x7f\\]/.test(decoded) || hasDotDotSegment(decoded)) return null;

  const normalized = path.posix.normalize(rawPath);
  if (!normalized.startsWith("/") || hasDotDotSegment(normalized)) return null;

  return {
    pathname: normalized,
    forwardPath: `${normalized}${rawQuery}`,
  };
}

export function isS3BucketPath(pathname, bucket = S3_BUCKET) {
  return bucket !== "" && (pathname === `/${bucket}` || pathname.startsWith(`/${bucket}/`));
}

export function isBackendPath(pathname) {
  return (
    pathname === "/apis" ||
    pathname.startsWith("/apis/") ||
    pathname === "/openapi" ||
    pathname.startsWith("/openapi/") ||
    pathname === "/livez" ||
    pathname === "/readyz"
  );
}

export function resolveTargetForPath(
  pathname,
  targets = { nodeAgent: NODE_AGENT_URL, s3: S3_URL, api: APISERVER_URL, internal: INTERNAL_URL, bucket: S3_BUCKET },
  forwardPath = "",
) {
  if (targets.nodeAgent && isNodeAgentFileTicket(pathname, forwardPath)) return targets.nodeAgent;
  if (isS3BucketPath(pathname, targets.bucket)) return targets.s3;
  return isBackendPath(pathname) ? targets.api : targets.internal;
}

export function isAllowedUpgradeOrigin(originHeader, hostHeader) {
  if (!originHeader) return true;
  if (!hostHeader) return false;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return parsed.host.toLowerCase() === String(hostHeader).trim().toLowerCase();
  } catch {
    return false;
  }
}

export function buildUpstreamHeaders(req, target, trustProxy = TRUST_PROXY) {
  const headers = { ...req.headers };
  delete headers["x-forwarded-for"];
  delete headers["x-real-ip"];
  const remoteAddr = req.socket?.remoteAddress || "";
  if (remoteAddr) {
    if (trustProxy && typeof req.headers["x-forwarded-for"] === "string" && req.headers["x-forwarded-for"].trim()) {
      headers["x-forwarded-for"] = `${req.headers["x-forwarded-for"].trim()}, ${remoteAddr}`;
    } else {
      headers["x-forwarded-for"] = remoteAddr;
    }
    headers["x-real-ip"] = remoteAddr;
  }
  headers.host = target.host;
  return headers;
}

function targetPort(target) {
  if (target.port) return Number(target.port);
  return target.protocol === "https:" ? 443 : 80;
}

function writeRawHeaders(statusCode, statusMessage, rawHeaders) {
  let head = `HTTP/1.1 ${statusCode || 502} ${statusMessage || ""}\r\n`;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    head += `${rawHeaders[i]}: ${rawHeaders[i + 1]}\r\n`;
  }
  return `${head}\r\n`;
}

export function createProxyServer(targets = { nodeAgent: NODE_AGENT_URL, s3: S3_URL, api: APISERVER_URL, internal: INTERNAL_URL, bucket: S3_BUCKET, trustProxy: TRUST_PROXY }) {
  const server = http.createServer((req, res) => {
    const safe = sanitizeProxyUrl(req.url);
    if (!safe) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }

    const target = resolveTargetForPath(safe.pathname, targets, safe.forwardPath);
    const client = target.protocol === "https:" ? https : http;
    let activeProxyRes = null;

    const proxyReq = client.request(
      {
        hostname: target.hostname,
        port: targetPort(target),
        path: safe.forwardPath,
        method: req.method,
        headers: buildUpstreamHeaders(req, target, targets.trustProxy),
      },
      (proxyRes) => {
        activeProxyRes = proxyRes;
        proxyRes.on("error", () => {
          if (!res.destroyed) res.destroy();
        });
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );

    const abortUpstream = () => {
      if (!proxyReq.destroyed) proxyReq.destroy();
      if (activeProxyRes && !activeProxyRes.destroyed) activeProxyRes.destroy();
    };

    req.on("aborted", abortUpstream);
    req.on("error", abortUpstream);
    res.on("error", abortUpstream);
    res.on("close", () => {
      if (!res.writableEnded) abortUpstream();
    });

    proxyReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      }
      if (!res.writableEnded) {
        res.end("Bad Gateway");
      }
    });
    req.pipe(proxyReq);
  });

  server.requestTimeout = 0;

  server.on("upgrade", (req, socket, head) => {
    const safeDestroy = () => {
      if (!socket.destroyed) socket.destroy();
    };
    socket.on("error", safeDestroy);

    const safe = sanitizeProxyUrl(req.url);
    if (!safe) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    if (!isAllowedUpgradeOrigin(req.headers.origin, req.headers.host)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    if (isS3BucketPath(safe.pathname, targets.bucket)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }

    socket.setTimeout(0);
    socket.setNoDelay(true);
    socket.setKeepAlive(true);

    const target = resolveTargetForPath(safe.pathname, targets, safe.forwardPath);
    const client = target.protocol === "https:" ? https : http;
    let upgraded = false;
    const proxyReq = client.request({
      hostname: target.hostname,
      port: targetPort(target),
      path: safe.forwardPath,
      method: req.method || "GET",
      headers: buildUpstreamHeaders(req, target, targets.trustProxy),
    });

    const abortPreUpgrade = () => {
      if (!upgraded && !proxyReq.destroyed) proxyReq.destroy();
      safeDestroy();
    };
    req.on("error", abortPreUpgrade);
    socket.on("close", () => {
      if (!upgraded && !proxyReq.destroyed) proxyReq.destroy();
    });

    proxyReq.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
      upgraded = true;
      proxySocket.setTimeout(0);
      proxySocket.setNoDelay(true);
      proxySocket.setKeepAlive(true);

      socket.write(
        writeRawHeaders(
          proxyRes.statusCode || 101,
          proxyRes.statusMessage || "Switching Protocols",
          proxyRes.rawHeaders,
        ),
      );
      if (proxyHead && proxyHead.length > 0) {
        socket.write(proxyHead);
      }
      proxySocket.pipe(socket);
      socket.pipe(proxySocket);

      const teardown = () => {
        if (!socket.destroyed) socket.destroy();
        if (!proxySocket.destroyed) proxySocket.destroy();
      };
      socket.on("error", teardown);
      proxySocket.on("error", teardown);
      socket.on("close", teardown);
      proxySocket.on("close", teardown);
    });

    proxyReq.on("response", (proxyRes) => {
      proxyRes.on("error", safeDestroy);
      socket.write(
        writeRawHeaders(proxyRes.statusCode, proxyRes.statusMessage, proxyRes.rawHeaders),
      );
      proxyRes.pipe(socket);
    });

    proxyReq.on("error", () => {
      if (!socket.destroyed) {
        socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      }
    });

    if (head && head.length > 0) {
      proxyReq.write(head);
    }
    proxyReq.end();
  });

  return server;
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const nextChild = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: {
      ...process.env,
      HOSTNAME: INTERNAL_HOST,
      PORT: String(INTERNAL_PORT),
    },
    stdio: "inherit",
  });

  nextChild.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });

  const server = createProxyServer();
  server.listen(LISTEN_PORT, LISTEN_HOST);

  const shutdown = (signal) => {
    server.close(() => {
      if (!nextChild.killed) {
        nextChild.kill(signal);
      }
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
