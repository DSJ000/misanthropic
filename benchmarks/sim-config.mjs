/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

export const UA = "ClaudeBot/1.0";

// "Full nastiest" tarpit settings for the simulation.
export const NASTY = {
  mode: "tarpit",
  autoUpdate: false,
  pow: {
    bits: 20,
    secret: "nasty-secret",
    ttlMs: 600000,
    escalate: { after: 5, stepBits: 1, maxBits: 26 },
  },
  maze: {
    minLinks: 100,
    maxLinks: 120,
    paragraphs: [10, 12],
    wordsPerParagraph: [120, 160],
    noiseRatio: 1.0,
    junk: { bytes: 1024 * 1024 },
    sitemap: { urls: 50000 },
    poison: true,
  },
  // Drip shortened from the 10-65 s default so the simulation finishes in one sitting.
  drip: { minMs: 3000, maxMs: 8000 },
};
