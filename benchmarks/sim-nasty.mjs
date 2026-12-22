/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { NASTY, UA } from "./sim-config.mjs";

const require = createRequire(import.meta.url);
const pow = require("../lib/pow.js");

const SERVER = new URL("./sim-server.mjs", import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], { stdio: ["ignore", "pipe", "inherit"] });
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d.toString();
      const m = buf.match(/PORT (\d+)/);
      if (m) resolve({ child, port: Number(m[1]) });
    });
    child.on("exit", (code) => {
      if (!buf.match(/PORT/)) reject(new Error("server exited " + code));
    });
  });
}

function procCpuMs(pid) {
  const s = readFileSync(`/proc/${pid}/stat`, "utf8");
  const rest = s.slice(s.lastIndexOf(")") + 2).split(" ");
  return (Number(rest[11]) + Number(rest[12])) * 10; // USER_HZ = 100
}

function rssKb(pid) {
  try {
    const s = readFileSync(`/proc/${pid}/status`, "utf8");
    const m = s.match(/VmRSS:\s+(\d+)/);
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

function decodeC(c) {
  return JSON.parse(Buffer.from(c.split(".")[1], "base64url").toString("utf8"));
}

/** Solve a challenge with the exact inline JS solver shipped in the pages (fresh V8 context per solve). */
function solveInline(seed, bits) {
  return new Promise((resolve) => {
    const sandbox = {
      setTimeout,
      atob: (s) => Buffer.from(s, "base64").toString("binary"),
      console,
    };
    vm.createContext(sandbox);
    vm.runInContext(pow.INLINE_SOLVER, sandbox);
    const t0 = performance.now();
    sandbox.__cb = (nonce) => resolve({ nonce, ms: performance.now() - t0, hashes: Number(nonce) + 1 });
    vm.runInContext(`solvePow(${JSON.stringify(seed)}, ${bits}, function (n) { __cb(n); })`, sandbox);
  });
}

async function timedFetch(url, headers) {
  const t0 = performance.now();
  const res = await fetch(url, { headers });
  const body = await res.text();
  return { res, body, ms: performance.now() - t0 };
}

function emptyStats() {
  return {
    sitemap: { bytes: 0, ms: 0 },
    gate: { count: 0, bytes: 0, ms: 0 },
    maze: { count: 0, bytes: 0, ms: 0 },
    junk: { count: 0, bytes: 0, ms: 0 },
    solve: { count: 0, ms: 0, hashes: 0, bits: [] },
    errors: [],
  };
}

/* ------------------------- smart, JS-capable crawler ------------------------- */

async function runSmart() {
  const wallStart = performance.now();
  const { child, port } = await startServer();
  const base = `http://127.0.0.1:${port}`;
  const pid = child.pid;
  const cpu0 = procCpuMs(pid);
  let peakRss = 0;
  const rssTimer = setInterval(() => {
    peakRss = Math.max(peakRss, rssKb(pid));
  }, 250);
  const stats = emptyStats();
  const checks = {};

  // 1. Sitemap discovery (no proof needed)
  const sm = await timedFetch(base + "/sitemap.xml", { "user-agent": UA });
  stats.sitemap.bytes = sm.body.length;
  stats.sitemap.ms = sm.ms;
  const locs = [...sm.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  checks.sitemapLocs = locs.length;
  checks.sitemapStatus = sm.res.status;

  async function fetchContent(path, providedC = null) {
    let c = providedC;
    if (!c) {
      const g = await timedFetch(base + path, { "user-agent": UA });
      stats.gate.count++;
      stats.gate.bytes += g.body.length;
      stats.gate.ms += g.ms;
      c = g.res.headers.get("x-misanthropic-challenge");
      if (g.res.status !== 403 || !c) {
        stats.errors.push(`gate ${g.res.status} for ${path}`);
        return null;
      }
    }
    const payload = decodeC(c);
    const solved = await solveInline(payload.s, payload.b);
    stats.solve.count++;
    stats.solve.ms += solved.ms;
    stats.solve.hashes += solved.hashes;
    stats.solve.bits.push(payload.b);

    const target = `${base}${path}?c=${encodeURIComponent(c)}&n=${solved.nonce}`;
    const m = await timedFetch(target, { "user-agent": UA });
    if (m.res.status !== 200) {
      stats.errors.push(`maze ${m.res.status} for ${path}`);
      return null;
    }
    return { html: m.body, ms: m.ms, bytes: m.body.length, bits: payload.b };
  }

  // 2. Crawl the first N sitemap URLs with concurrency 4 (4 parallel browser tabs)
  const PAGES = 12;
  const urls = locs.slice(1, 1 + PAGES).map((u) => new URL(u).pathname);
  const pages = new Array(urls.length).fill(null);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const i = nextIndex++;
      if (i >= urls.length) return;
      const path = urls[i];
      const r = await fetchContent(path);
      if (!r) continue;
      stats.maze.count++;
      stats.maze.bytes += r.bytes;
      stats.maze.ms += r.ms;
      pages[i] = { path, html: r.html, bits: r.bits };
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));

  // 3. Inspect the first page and follow one gated link + one junk-sink link
  const first = pages.find(Boolean);
  if (first) {
    checks.mazeBytesFirst = first.bytes;
    checks.firstPoison = /class="poison"/.test(first.html);
    checks.firstNoiseBlocks = (first.html.match(/display:none/g) || []).length;
    const hrefs = [...first.html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
    checks.anchorsFirst = hrefs.length;
    const junkHref = hrefs.find((h) => h.startsWith("/junk/"));
    const normalHref = hrefs.find((h) => !h.startsWith("/junk/"));

    for (const href of [normalHref, junkHref]) {
      if (!href) continue;
      const u = new URL(href, base);
      const path = u.pathname;
      const c = u.searchParams.get("c");
      const r = await fetchContent(path, c);
      if (!r) continue;
      if (path.startsWith("/junk/")) {
        stats.junk.count++;
        stats.junk.bytes += r.bytes;
        stats.junk.ms += r.ms;
        checks.junkPageBytes = r.bytes;
        checks.junkHasLinks = /<a href="\/[^"]+\?c=m1\./.test(r.html);
      } else {
        stats.maze.count++;
        stats.maze.bytes += r.bytes;
        stats.maze.ms += r.ms;
        checks.followedLinkSolved = true;
      }
    }
  }

  const cpuMs = procCpuMs(pid) - cpu0;
  clearInterval(rssTimer);
  const serverStats = await (await fetch(base + "/_misanthropic/stats")).json();
  child.kill("SIGTERM");
  await sleep(150);

  return { base, stats, checks, serverCpuMs: cpuMs, serverPeakRssKb: peakRss, serverStats, wallMs: performance.now() - wallStart };
}

/* ------------------------- dumb, no-JS crawler ------------------------- */

async function runDumb() {
  const wallStart = performance.now();
  const { child, port } = await startServer();
  const base = `http://127.0.0.1:${port}`;
  const pid = child.pid;
  const cpu0 = procCpuMs(pid);
  let peakRss = 0;
  const t = setInterval(() => {
    peakRss = Math.max(peakRss, rssKb(pid));
  }, 250);

  const MAX = 12;
  const queue = ["/archive/2025/dumb-start"];
  const seen = new Set(queue);
  let index = 0;
  let fetched = 0;
  let bytes = 0;
  let msSum = 0;
  const statuses = [];
  const linksPerPage = [];
  let anyPoison = false;
  let contentPages = 0;

  async function worker() {
    while (true) {
      if (index >= queue.length || fetched >= MAX) return;
      const path = queue[index++];
      fetched++;
      const r = await timedFetch(base + path, { "user-agent": UA });
      statuses.push(r.res.status);
      bytes += r.body.length;
      msSum += r.ms;
      if (/class="poison"/.test(r.body)) anyPoison = true;
      if (r.res.status === 200) contentPages++;
      const hrefs = [...r.body.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
      linksPerPage.push(hrefs.length);
      for (const h of hrefs) {
        if (queue.length >= 400) break;
        const u = new URL(h, base);
        if (!seen.has(u.pathname)) {
          seen.add(u.pathname);
          queue.push(u.pathname);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));

  const cpuMs = procCpuMs(pid) - cpu0;
  clearInterval(t);
  const serverStats = await (await fetch(base + "/_misanthropic/stats")).json();
  child.kill("SIGTERM");
  await sleep(150);
  return {
    fetched,
    statuses,
    bytes,
    avgMs: msSum / fetched,
    avgLinksPerPage: linksPerPage.reduce((a, b) => a + b, 0) / linksPerPage.length,
    queuedUrls: queue.length,
    contentPages,
    anyPoison,
    serverCpuMs: cpuMs,
    serverPeakRssKb: peakRss,
    wallMs: performance.now() - wallStart,
    serverStats,
  };
}

/* --------------------------------- main --------------------------------- */

import { writeFileSync } from "node:fs";

const smart = await runSmart();
const dumb = await runDumb();
const result = { config: NASTY, smart, dumb };
writeFileSync("/tmp/sim-nasty-result.json", JSON.stringify(result, null, 2));

const totalCrawlerBytes =
  smart.stats.sitemap.bytes + smart.stats.gate.bytes + smart.stats.maze.bytes + smart.stats.junk.bytes;
console.log("=== SMART JS-CAPABLE CRAWLER ===");
console.log(JSON.stringify({
  wallMs: Math.round(smart.wallMs),
  requests: { sitemap: 1, gates: smart.stats.gate.count, mazePages: smart.stats.maze.count, junkPages: smart.stats.junk.count },
  bytes: {
    sitemap: smart.stats.sitemap.bytes,
    gates: smart.stats.gate.bytes,
    maze: smart.stats.maze.bytes,
    junk: smart.stats.junk.bytes,
    total: totalCrawlerBytes,
  },
  solve: {
    count: smart.stats.solve.count,
    cpuMs: Math.round(smart.stats.solve.ms),
    hashes: smart.stats.solve.hashes,
    hashesPerSec: Math.round(smart.stats.solve.hashes / (smart.stats.solve.ms / 1000)),
    bits: smart.stats.solve.bits,
  },
  checks: smart.checks,
  errors: smart.stats.errors,
  serverCpuMs: smart.serverCpuMs,
  serverPeakRssKb: smart.serverPeakRssKb,
}, null, 2));
console.log("=== DUMB NO-JS CRAWLER (follows gate links) ===");
console.log(JSON.stringify({
  wallMs: Math.round(dumb.wallMs),
  fetched: dumb.fetched,
  statuses: [...new Set(dumb.statuses)].map((st) => `${dumb.statuses.filter((x) => x === st).length}x${st}`),
  bytes: dumb.bytes,
  avgMs: Math.round(dumb.avgMs),
  avgLinksPerPage: Math.round(dumb.avgLinksPerPage),
  urlsQueuedFromPages: dumb.queuedUrls,
  contentPages: dumb.contentPages,
  anyPoison: dumb.anyPoison,
  serverCpuMs: dumb.serverCpuMs,
  serverPeakRssKb: dumb.serverPeakRssKb,
  serverStats: { gate: dumb.serverStats.gate, maze: dumb.serverStats.maze },
}, null, 2));
