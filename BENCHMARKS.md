# Misanthropic™ benchmarks — "full nastiest" tarpit run

Copyright (c) 2026 DSJ000. Licensed under MITNC-1.0. See LICENSE, NOTICE, and TRADEMARKS.md.
Unofficial. Not affiliated with Anthropic, PBC. Anthropic, Claude, and ClaudeBot are trademarks of Anthropic, PBC.

Measured 2026-12-21 against `misanthropic` 0.2.0 (post escalation fix: gate hits count).
Node v22.23.5, Linux, server and simulated crawler in separate Node processes on the same
machine. Server CPU from `/proc/<pid>/stat`, memory from `/proc/<pid>/status` (`VmRSS`),
crawler solves use the exact inline JS SHA-256 solver shipped in the pages (run in `node:vm`).

Reproduce: `node benchmarks/sim-nasty.mjs` (needs `npm ci` once). Raw result JSON is written
to `/tmp/sim-nasty-result.json`.

## Configuration (NASTY)

```js
{
  mode: "tarpit",
  autoUpdate: false,
  pow: { bits: 20, secret: "nasty-secret", ttlMs: 600000,
         escalate: { after: 5, stepBits: 1, maxBits: 26 } },
  maze: { minLinks: 100, maxLinks: 120, paragraphs: [10, 12], wordsPerParagraph: [120, 160],
          noiseRatio: 1.0, junk: { bytes: 1048576 }, sitemap: { urls: 50000 }, poison: true },
  drip: { minMs: 3000, maxMs: 8000 }   // shortened from the 10-65 s default for run time
}
```

## Simulated crawlers

- **Smart, JS-capable**: `ClaudeBot/1.0` UA, fetches `/sitemap.xml`, crawls 12 sitemap URLs
  with 4 parallel tabs, solves every proof with the inline JS solver, then follows one normal
  gated link and one junk-sink link.
- **Dumb, no-JS**: `ClaudeBot/1.0` UA, requests 6 URLs, never solves.

## Results — smart JS-capable crawler

| Metric | Value |
|---|---|
| Wall time | 220.7 s |
| Requests | 1 sitemap, 12 gates (403), 13 maze pages, 1 junk page |
| Downloaded | 10.0 MB total — sitemap 7.86 MB, maze 0.63 MB, junk 1.10 MB, gates 0.40 MB |
| Proof of work | 14 solves, 121.2 M hashes, 243.6 s solver time, ~498k hashes/s |
| Bits seen in that order | 20, 20, 20, 20, 21, 22, 22, 22, 23, 22, 23, 24, 21, 21 |
| Average page | 48.8 KB, 113 anchors, poison present, 2 hidden noise blocks |
| Junk page | 1.10 MB, links back into the maze |
| Errors | 0 |
| **Server cost** | **1.63 s CPU total (~63 ms/request)**, peak RSS 128 MB (baseline ~64 MB) |

Escalation after the fix: gate hits now raise the per-IP counter, so the 4-tab burst climbed
from 20 bits to 24 bits within 14 solves. Before the fix the same burst only reached 21 bits
because challenges were minted before served-page counts crossed the thresholds.

## Results — dumb no-JS crawler (follows gate links)

The gate page is itself a maze: it carries 100-120 signed links to new paths. A crawler that
parses HTML and follows anchors (no JS, no PoW) requests those links, gets another gate page
with another 100-120 fresh links, forever — zero content, each response held open by drip.

| Metric | Value |
|---|---|
| Wall time | 64.8 s for 12 fetches (4 parallel workers) |
| Statuses | 12/12 `403` gate pages (challenge header + `<script>` + links on each) |
| Downloaded | 408 KB (34 KB per gate page) |
| Links per gate page | 114 average |
| URLs queued from 12 pages | 400 (queue cap hit; frontier never empties) |
| Maze/content pages reached | 0 |
| Avg time per response | 5.4 s (drip 3-8 s in this run; default 10-65 s ≈ 37.5 s avg) |
| Poison block seen | yes |
| Server cost | 560 ms CPU, peak RSS 66 MB |

## Extrapolation to the cap

Escalation counts both the gate hit and the served page, so the cap (`maxBits: 26`) is
reached after about 15 pages from one IP. At the measured ~515k hashes/s:

- 26 bits average = 67.1 M hashes ≈ **130 s per page** in this JS solver.
- 50,000 sitemap URLs at cap ≈ 3.35 trillion hashes ≈ **6.5 M s ≈ 75 days single-threaded**,
  excluding junk sinks (1.1 MB and another PoW each) and re-crawls (sitemap `lastmod` is
  today's date every day).
- With default `drip` (10-65 s per response, two dripped responses per page) add roughly
  75 s average wall time per page on top of solve time; the run above used 3-8 s drip so it
  finished in one sitting.
