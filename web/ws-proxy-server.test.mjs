import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  buildUpstreamHeaders,
  createProxyServer,
  isAllowedUpgradeOrigin,
  sanitizeProxyUrl,
} from "./ws-proxy-server.mjs";

test("sanitizeProxyUrl rejects traversal and preserves safe paths and queries", () => {
  assert.equal(sanitizeProxyUrl("/apis/../metrics"), null);
  assert.equal(sanitizeProxyUrl("/apis/%2e%2e/metrics"), null);
  assert.equal(sanitizeProxyUrl("/apis/%2E%2E/metrics"), null);
  assert.equal(sanitizeProxyUrl("/gamepanel-backups/../other-bucket/key"), null);
  assert.equal(sanitizeProxyUrl("/apis/foo%2fbar"), null);
  assert.equal(sanitizeProxyUrl("/apis/foo\\bar"), null);
  assert.equal(sanitizeProxyUrl("http://evil.example/apis"), null);

  const safeApi = sanitizeProxyUrl("/apis/core.gamepanel.io/v1/tenants/t1/instances/s1/files?path=a%20b.txt&sig=x%2Fy");
  assert.deepEqual(safeApi, {
    pathname: "/apis/core.gamepanel.io/v1/tenants/t1/instances/s1/files",
    forwardPath: "/apis/core.gamepanel.io/v1/tenants/t1/instances/s1/files?path=a%20b.txt&sig=x%2Fy",
  });

  const safeS3 = sanitizeProxyUrl("/gamepanel-backups/t1/bak.tar.gz?X-Amz-Signature=abc123");
  assert.deepEqual(safeS3, {
    pathname: "/gamepanel-backups/t1/bak.tar.gz",
    forwardPath: "/gamepanel-backups/t1/bak.tar.gz?X-Amz-Signature=abc123",
  });
});

test("isAllowedUpgradeOrigin enforces same-origin host matching", () => {
  assert.equal(isAllowedUpgradeOrigin(undefined, "panel.example.com"), true);
  assert.equal(isAllowedUpgradeOrigin("https://panel.example.com", "panel.example.com"), true);
  assert.equal(isAllowedUpgradeOrigin("http://localhost:3000", "localhost:3000"), true);
  assert.equal(isAllowedUpgradeOrigin("https://evil.example.com", "panel.example.com"), false);
  assert.equal(isAllowedUpgradeOrigin("javascript:alert(1)", "panel.example.com"), false);
});

test("buildUpstreamHeaders does not trust spoofed X-Forwarded-For by default", () => {
  const req = {
    headers: {
      "x-forwarded-for": "1.2.3.4",
      "x-real-ip": "1.2.3.4",
      authorization: "Bearer tok",
    },
    socket: { remoteAddress: "10.0.0.5" },
  };
  const headers = buildUpstreamHeaders(req, new URL("http://apiserver:8080"), false);
  assert.equal(headers["x-forwarded-for"], "10.0.0.5");
  assert.equal(headers["x-real-ip"], "10.0.0.5");
  assert.equal(headers.host, "apiserver:8080");
});

test("proxy rejects traversal with 400 and destroys upstream on client abort", async () => {
  let upstreamAborted;
  const abortedPromise = new Promise((resolve) => {
    upstreamAborted = resolve;
  });
  let upstreamHit = false;

  const apiServer = http.createServer((req, res) => {
    upstreamHit = true;
    req.on("close", () => {
      if (!res.writableEnded) upstreamAborted(true);
    });
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.write("streaming...");
  });

  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddr = apiServer.address();
  const apiUrl = new URL(`http://127.0.0.1:${apiAddr.port}`);

  const proxy = createProxyServer({
    s3: apiUrl,
    api: apiUrl,
    internal: apiUrl,
    bucket: "gamepanel-backups",
    trustProxy: false,
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const proxyAddr = proxy.address();

  try {
    const status = await new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: "127.0.0.1", port: proxyAddr.port, path: "/apis/../metrics", method: "GET" },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 400);
    assert.equal(upstreamHit, false);

    const streamReq = http.request({
      hostname: "127.0.0.1",
      port: proxyAddr.port,
      path: "/apis/core.gamepanel.io/v1/stream",
      method: "GET",
    });
    await new Promise((resolve) => {
      streamReq.on("response", (res) => {
        res.once("data", () => {
          streamReq.destroy();
          resolve();
        });
      });
      streamReq.on("error", () => resolve());
      streamReq.end();
    });

    const aborted = await Promise.race([
      abortedPromise,
      new Promise((resolve) => setTimeout(() => resolve(false), 1500)),
    ]);
    assert.equal(aborted, true);
  } finally {
    proxy.close();
    apiServer.close();
  }
});
