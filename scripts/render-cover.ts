/**
 * render-cover.ts - render docs/cover.html to docs/assets/cover.png (1920x1080).
 *
 *   pnpm exec tsx scripts/render-cover.ts
 */
import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const HTML = resolve(import.meta.dirname, "..", "docs", "cover.html");
const OUT = resolve(import.meta.dirname, "..", "docs", "assets");
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await ctx.newPage();
await page.goto(pathToFileURL(HTML).href, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.screenshot({ path: join(OUT, "cover.png") });
console.log(`wrote docs/assets/cover.png`);
await browser.close();
