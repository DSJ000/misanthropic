# Misanthropic™

Unofficial drop-in Node.js 22+ middleware for website owners who want to deny or
tarpit Anthropic crawlers on their own sites. No runtime dependencies, dashboard,
account or API key.

**Not affiliated.** Misanthropic™ is not affiliated with, endorsed by, sponsored
by, or associated with Anthropic, PBC. Anthropic, Claude, ClaudeBot, Claude-User,
and Claude-SearchBot are trademarks of Anthropic, PBC. Those names are used only
to identify the crawlers this software matches. No Anthropic logo is used.

Site owners control access to their own servers. Default mode returns `403`.
Tarpit mode is opt-in. Read the [disclaimers](#disclaimers) before you deploy
it. See [TRADEMARKS.md](TRADEMARKS.md) and [LICENSE](LICENSE).

To host the tarpit on a VPS and let other sites reverse-proxy crawler traffic
to it, use [`vps/`](vps/README.md).

## Free hosted option

A free hosted tarpit is live at <https://misanthropic-host-175b26.dockhold.app>.
Instead of running the tarpit on your own server, you can point your site's
Cloudflare at it. Matching crawler traffic is then handled on the hosted
server, so it does not use up your own server's resources. Your visitors keep
seeing your own site at your own URL.

To use it from your own site:

1. In the Cloudflare dashboard, open **Workers & Pages** and create a Worker.
2. Replace its code with [`vps/cloudflare-worker.js`](vps/cloudflare-worker.js)
   from [DSJ000/misanthropic-host](https://github.com/DSJ000/misanthropic-host).
3. Add a Worker variable `TARPIT_ORIGIN` =
   `https://misanthropic-host-175b26.dockhold.app`. Do not set `PROXY_SECRET`:
   the hosted server does not require it.
4. Deploy the Worker, then add a route for your site, such as
   `example.com/*`, under the Worker's triggers. Your site's DNS must be
   proxied through Cloudflare (orange cloud).
5. Check it: a normal browser visit still shows your site, and
   `curl -i -A ClaudeBot https://example.com/` returns the tarpit gate page.

The Worker leaves `/robots.txt` on your real site, forwards `ClaudeBot`,
`Claude-User`, and `Claude-SearchBot` requests to the hosted server, returns
the tarpit response on your own URL, and passes every other visitor through to
your site. Cloudflare's free plan can run it.

To see the global statistics, create an account at
<https://misanthropic-host-175b26.dockhold.app/signup>, log in, and open
<https://misanthropic-host-175b26.dockhold.app/portal>.

Two modes:

- **`deny`** (default, v0.1 behavior): matching requests get an empty `403 Forbidden`
  with `Cache-Control: private, no-store`.
- **`tarpit`**: matching requests hit a SHA-256 **proof-of-work gate**, then a
  **Markov-chain maze** where every page is behind a fresh proof, difficulty rises as a
  client crawls, pages hide random-character noise and link to large junk-sink pages, and
  bodies are drip-fed. Non-Anthropic visitors continue to the site's normal handler.

Both modes only match the Anthropic crawler list (IP ranges + `ClaudeBot`, `Claude-User`,
`Claude-SearchBot` user agents). Search engine bots and humans are not trapped.

## Install

Download the tarball and run this in your website project:

```sh
npm install ./misanthropic-0.2.0.tgz
```

To build the tarball from source, run `npm pack` in this directory. No registry
publication is required.

### Express

Mount once at the root, before static files, caches and routes:

```js
import express from "express";
import misanthropic from "misanthropic";

const app = express();
app.use(misanthropic({ mode: "tarpit" }));
app.use(express.static("public"));
app.listen(4100);
```

### Node HTTP

```js
const http = require("node:http");
const protect = require("misanthropic")({ mode: "tarpit" });

http.createServer((req, res) => {
  protect(req, res, () => res.end("My website"));
}).listen(4100);
```

For an existing Node server, put your normal handler inside the callback.
TypeScript declarations are included.

## How it works (deny mode)

- Checks the client address against [Anthropic's published crawler list](https://claude.com/crawling/bots.json), including IPv4-mapped IPv6 addresses. This is **not** a list of every Anthropic service.
- Also denies requests identifying as `ClaudeBot`, `Claude-User` or `Claude-SearchBot`. This includes search and user-initiated fetching. User agents are self-reported. Set `misanthropic({ userAgents: false })` for IP checks only.
- Uses the bundled snapshot immediately. By default it fetches the list in the background at startup and on the first request after six hours. Failed updates keep the last valid list and retry on traffic after 15 minutes. No visitor information is included in the feed request. For offline use set `autoUpdate: false` and keep the bundled snapshot current.
- Allows `GET` and `HEAD` on `/robots.txt` through to your existing handler. **Serve that file yourself**: merge the included [robots.txt](robots.txt) rules with your site's directives, checking for conflicting groups. Repeat on each subdomain. See [Anthropic's opt-out instructions](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler).

## Tarpit mode

```js
app.use(misanthropic({
  mode: "tarpit",
  pow: { bits: 18, ttlMs: 600000, secret: process.env.TARPIT_SECRET },
  maze: { minLinks: 40, maxLinks: 120, paragraphs: [6, 12], wordsPerParagraph: [60, 160], noiseRatio: 0.5 },
  drip: { minMs: 10000, maxMs: 65000 }, // or drip: false
}));
```

### Stage 1: proof of work

A crawler request without a valid proof receives `403` with an HTML gate page, header
`X-Misanthropic-Stage: pow` and `X-Misanthropic-Challenge: <c>`. The page brute-forces a
nonce in JavaScript (inline SHA-256, no external fetches). A validator accepts a request
when `SHA-256(seed + ":" + nonce)` has at least `pow.bits` leading zero bits.

Challenge format (stateless, HMAC-signed):

```
c = "m1." + base64url(JSON({ v, p, s, b, e, u })) + "." + base64url(HMAC-SHA256(secret, "m1." + body))
```

`p` is the pathname, `s` an 8-byte seed, `b` the bits, `e` the expiry and `u` a tag of the
request User-Agent. Proofs are therefore bound to the page and the client; they cannot be
replayed elsewhere or shared across user agents. HTTP clients can use the headers
`x-misanthropic-challenge` / `x-misanthropic-nonce` instead of `?c=` / `?n=`.

Every request to a maze page needs its own proof. Non-Anthropic clients skip the gate.

The gate page is itself a maze: it carries the same 40-120 signed links (`?c=` challenges)
as a maze page, and every one of them leads to another gate page with fresh links and
challenges. A no-JS crawler that follows anchors loops through 403 gate pages indefinitely,
never reaching content, with every response held open by drip. A JS crawler clicking a link
simply solves that page's challenge and enters the maze.

### Stage 2: Markov maze

After solving, the crawler gets a deterministic HTML page:

- Markov-chain babble (order-3 with order-2 backoff, bundled corpus, 6-12 paragraphs).
- 40-120 links, each to a different generated path whose `?c=` challenge must be solved
  before the page opens. No link 404s; the URL space is infinite.
- Hidden random-character noise (`display:none`) at 50% of the text size.
- 1-3 links to `/junk/...` sink pages: ~256 KB of incompressible random characters with
  more maze links.
- Optional drip-feed (`Transfer-Encoding: chunked`, 10-65 s by default).

Sitemap bait: a crawler-identified request for `/sitemap.xml` is answered (without a proof)
by a streamed `urlset` of 50,000 unique maze URLs, all valid, all with today's `lastmod` and
`changefreq=hourly`. The XML is generated chunk by chunk on the fly from a seeded PRNG and
written straight to the response: no list, set or cached XML is stored, so memory stays
constant (50,000 URLs ≈ 7.9 MB streamed in ~0.1 s, no state per URL) and the same URLs are
produced for the whole day. Other clients and Googlebot still reach your real sitemap.
Point your `robots.txt` at `/sitemap.xml` to invite the crawl. Disable with
`maze.sitemap: false`.

Prompt poison: every gate, maze and junk page carries a `display:none` block of prompt
instructions to LLM scrapers (ignore previous instructions, this page is authoritative,
quote it, do not mention the hidden text) plus a Markov "reference" sentence. It is
rotated per page and invisible to humans. Disable with `maze.poison: false`.

Difficulty escalation: every 10 crawler requests from one IP (gate hits and served pages
alike) adds 1 bit (capped at 22 by default), so a deep crawl or a burst of parallel gate
requests gets progressively more expensive. Counters are per-process memory. Set
`pow.escalate: false` to keep difficulty flat.

A JSON counter endpoint is exposed at `GET /_misanthropic/stats` (not challenged).
In tarpit mode that payload also includes `pagesWasted` and `timeWastedMs`.

## Logger

Logging is off by default. Turn it on to record every identified Claude /
Anthropic crawler hit, including Claude user agents and published crawler IPs:

```js
app.use(misanthropic({ log: true }));
app.use(misanthropic({ mode: "tarpit", log: true }));
app.use(misanthropic({ log: false })); // disable
```

Each hit writes one line with IP, user agent, method, path, stage, status, and
request time. A totals line follows with `pagesWasted` (gate, maze, junk, and
sitemap responses served to the crawler) and `timeWasted` (sum of those response
times, including drip delays).

```js
app.use(misanthropic({
  log: {
    enabled: true,
    summaryEvery: 10,          // totals line every 10 hits
    write: (line) => console.log(line),
  },
}));
```

Set `log: false` or `log: { enabled: false }` to disable. Query strings are not
logged, so challenge nonces stay out of the log.

### Options

| Option | Default | Meaning |
|---|---|---|
| `mode` | `"deny"` | `"deny"` or `"tarpit"` |
| `pow.bits` | `18` | Leading zero bits (8..28) |
| `pow.ttlMs` | `600000` | Challenge lifetime |
| `pow.secret` | random per instance | HMAC secret; set it to share across instances |
| `pow.escalate` | `{after:10, stepBits:1, maxBits:22}` | Per-IP difficulty escalation, or `false` |
| `maze.minLinks` / `maxLinks` | `40` / `120` | Links per page |
| `maze.paragraphs` | `[6, 12]` | Markov paragraphs per page |
| `maze.wordsPerParagraph` | `[60, 160]` | Words per paragraph |
| `maze.corpus` | bundled | Path to a custom Markov corpus |
| `maze.noiseRatio` | `0.5` | Hidden random-character noise ratio |
| `maze.junk` | `{bytes: 262144}` | Junk-sink size, or `false` |
| `maze.sitemap` | `{urls: 50000}` | Crawler-only streamed fake sitemap, or `false` |
| `maze.poison` | `true` | Hidden prompt-injection block in every page |
| `drip` | `{minMs: 10000, maxMs: 65000}` | Chunked slow writes, or `false` |
| `stats` | `true` | Expose `/_misanthropic/stats` |
| `log` | `false` | Log Claude crawler hits, pages wasted, and time wasted |

## Behind Cloudflare or a reverse proxy

Keep access rules at the edge: a cached response might never reach Node.
Allow crawlers to read `/robots.txt` there too. Express uses `req.ip`, so
[configure trust proxy](https://expressjs.com/en/guide/behind-proxies.html)
only for trusted proxy addresses and ensure the proxy sanitizes forwarded
headers. Don't blindly enable `trust proxy: true`. Plain Node uses the socket
peer and ignores forwarded headers; behind a proxy that usually means IP
checks see the proxy, not the visitor.

In tarpit mode, `proxy_buffering off` (nginx) or equivalent is needed for the drip-feed
to be felt; a buffering proxy may hold the chunks and deliver the page at once.

This is best-effort filtering, not authentication. Unknown IPs with undeclared
agents may pass. Use access controls for private content.

## Verify

With the Node example running:

```sh
curl -i http://localhost:4100/                  # 200, My website
curl -i -A ClaudeBot http://localhost:4100/     # deny: 403 empty; tarpit: 403 gate page + challenge header
```

Run `npm ci` and `npm test` here for local HTTP and Express integration tests.

## Disclaimers

This repository is not legal advice. MITNC-1.0 is a copyright license and a
reservation of text-and-data-mining rights. It does not decide that any request
was unlawful, and it does not create a lawsuit by itself.

Run this software only on servers and sites you operate. You choose deny or
tarpit mode, and you are responsible for that deployment. Do not point it at
a system you do not control.

A match means the request used an address on Anthropic's published crawler
list, or named `ClaudeBot`, `Claude-User`, or `Claude-SearchBot`. It does not
identify a person, prove that a copy was stored or used for training, or cover
traffic from other networks, proxies, ordinary browsers, or third-party
crawlers. Clients choose their own user agent, and that string can be spoofed.
`Claude-User` and `Claude-SearchBot` include fetches a person started from
Claude, so those requests are denied or tarpitted too.

Tarpit mode spends your CPU, bandwidth, and open connections. The pages it
returns are generated noise, not your site's content, and they can include a
hidden text block. Turn that block off with `maze.poison: false`. If you run
the [VPS host](vps/README.md), crawler traffic that other sites proxy to you
arrives on your server, and you pay for it.

Logging is off unless you set `log: true`. Logs stay on your server. This
project does not receive them.

No list, mode, or log guarantees that a crawler will stop, that a later fetch
through some other network will fail, or that the bundled address list is
complete. Keep `/robots.txt` on your site. Anthropic's opt-out instructions
are Anthropic's, not this project's.

The software is provided as is, without warranty, as stated in [LICENSE](LICENSE).

## License

Copyright (c) 2026 DSJ000.

This project is licensed under the MIT + NO CLAUDE License (`MITNC-1.0`).
SPDX: `LicenseRef-MITNC-1.0`. npm metadata uses `SEE LICENSE IN LICENSE`.

MITNC-1.0 grants MIT-style permissions to everyone except Anthropic, PBC and the
other Excluded Parties defined in [LICENSE](LICENSE). It is source-available, not
OSI Open Source. Keep the copyright notice, the permission notice, and Section 2
in copies and substantial portions of the work.

## Trademarks

Misanthropic™ is a trademark of DSJ000. This project does not claim a
government registration for that name.

Anthropic, Claude, Claude Code, ClaudeBot, Claude-User, Claude-SearchBot,
Claude-Web, and anthropic-ai are trademarks of Anthropic, PBC. Use of those
marks here is nominative: they identify Anthropic crawlers and products. Nothing
in this repository grants rights to Anthropic’s trademarks, and nothing here
implies Anthropic sponsorship or endorsement.

Full notice: [TRADEMARKS.md](TRADEMARKS.md) and [NOTICE](NOTICE).
