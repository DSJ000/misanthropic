/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

"use strict";

const http = require("node:http");
const { isIP } = require("node:net");
const misanthropic = require("..");

function firstHeader(value) {
  if (!value) return "";
  return String(value).split(",")[0].trim();
}

function envFlag(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "off", "no"].includes(String(raw).toLowerCase());
}

function readConfig(overrides = {}) {
  const port = Number(overrides.port ?? process.env.PORT ?? 4100);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError("PORT must be an integer in [0, 65535]");
  }
  const mode = overrides.mode ?? process.env.MODE ?? "tarpit";
  if (mode !== "deny" && mode !== "tarpit") {
    throw new TypeError('MODE must be "deny" or "tarpit"');
  }
  return {
    host: overrides.host ?? process.env.HOST ?? "0.0.0.0",
    port,
    mode,
    log: overrides.log ?? envFlag("LOG", true),
    autoUpdate: overrides.autoUpdate ?? envFlag("AUTO_UPDATE", true),
    drip: overrides.drip ?? envFlag("DRIP", true),
    secret: overrides.secret ?? process.env.PROXY_SECRET ?? "",
    tarpitSecret: overrides.tarpitSecret ?? process.env.TARPIT_SECRET,
    userAgents: overrides.userAgents ?? envFlag("USER_AGENTS", true),
  };
}

function applyProxyHeaders(req) {
  const forwardedHost = firstHeader(req.headers["x-forwarded-host"]);
  if (forwardedHost) req.headers.host = forwardedHost;

  const forwardedFor = firstHeader(req.headers["x-forwarded-for"] || req.headers["cf-connecting-ip"]);
  if (forwardedFor && isIP(forwardedFor)) req.ip = forwardedFor;
}

function createVpsServer(overrides = {}) {
  const cfg = readConfig(overrides);
  const protect = misanthropic({
    mode: cfg.mode,
    log: cfg.log,
    autoUpdate: cfg.autoUpdate,
    userAgents: cfg.userAgents,
    drip: cfg.drip ? undefined : false,
    pow: cfg.tarpitSecret ? { secret: cfg.tarpitSecret } : undefined,
  });

  const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    const path = url.split("?")[0];

    if ((req.method === "GET" || req.method === "HEAD") && path === "/healthz") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": "2",
      });
      return res.end(req.method === "HEAD" ? undefined : "ok");
    }

    if (cfg.secret && req.headers["x-misanthropic-proxy"] !== cfg.secret) {
      res.writeHead(401, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": "12",
      });
      return res.end(req.method === "HEAD" ? undefined : "unauthorized");
    }

    applyProxyHeaders(req);

    protect(req, res, () => {
      const body = "Misanthropic VPS tarpit. Non-crawler requests are not served here.";
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": String(Buffer.byteLength(body)),
      });
      res.end(req.method === "HEAD" ? undefined : body);
    });
  });

  server.misanthropic = cfg;
  return server;
}

function start(overrides = {}) {
  const server = createVpsServer(overrides);
  const { host, port, mode } = server.misanthropic;
  server.listen(port, host, () => {
    const address = server.address();
    console.log(`Misanthropic VPS listening on ${host}:${address.port} mode=${mode}`);
  });
  return server;
}

if (require.main === module) start();

module.exports = { createVpsServer, start, readConfig };
