/**
 * capture-readme-shots.ts – screenshot the live Folio app for the README.
 *
 *   pnpm --filter @folio/scripts exec tsx ../scripts/capture-readme-shots.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const BASE = "https://folio-ruddy-rho.vercel.app";
const OUT = resolve(import.meta.dirname, "..", "docs", "assets");
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "msedge", headless: true });

async function shot(tag: string, url: string, waitFor?: string, width = 1440, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  if (waitFor) await page.getByText(waitFor).first().waitFor({ timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${tag}.png`, fullPage: false });
  await ctx.close();
  console.log(`  ${tag}.png`);
}

await shot("app-home",     `${BASE}/`,                                   "Only the buyer can open it");
await shot("app-explore",  `${BASE}/explore`,                            "Files for sale");
await shot("app-howto",    `${BASE}/how-it-works`,                       "How it works");
await shot("app-verify",   `${BASE}/app/verify`,                         undefined);
await browser.close();
console.log("done");
