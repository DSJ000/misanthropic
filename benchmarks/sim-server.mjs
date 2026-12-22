/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { NASTY } from "./sim-config.mjs";

const require = createRequire(import.meta.url);
const misanthropic = require("../index.js");

const protect = misanthropic(NASTY);
const server = createServer((req, res) => protect(req, res, () => res.end("real site")));

server.listen(0, "127.0.0.1", () => {
  console.log("PORT " + server.address().port);
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 200).unref();
});
