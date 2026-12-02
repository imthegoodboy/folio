/**
 * shots.ts: screenshot every route at desktop (1440) and phone (390) width in
 * Microsoft Edge, and fail on horizontal overflow, console errors, uncaught
 * page errors or a missing landmark text. Read-only: no wallet is injected, so
 * pages show what a visitor without QoreX sees.
 *
 *   pnpm dev                     (in another terminal; or `pnpm build && pnpm preview`
 *                                 with UI_BASE=http://localhost:4173 to test the
 *                                 production bundle under the vercel.json CSP)
 *   pnpm shots                   PNGs go to web/ui-shots/
 *
 * Environment: UI_BASE (default http://localhost:5173), SHOTS_DIR, ONLY=home,status
 * (route names), WIDTHS=1440,390.
 */
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type ConsoleMessage, type Page } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.UI_BASE ?? "http://localhost:5173").replace(/\/$/, "");
const SHOTS = resolve(process.env.SHOTS_DIR ?? join(here, "..", "ui-shots"));
const ONLY = process.env.ONLY?.split(",").map((s) => s.trim()).filter(Boolean);

interface Viewport {
  tag: string;
  width: number;
  height: number;
  scale: number;
}

const ALL_VIEWPORTS: Viewport[] = [
  { tag: "d", width: 1440, height: 900, scale: 1 },
  { tag: "m", width: 390, height: 844, scale: 2 },
];
const WIDTHS = process.env.WIDTHS?.split(",").map(Number).filter(Number.isFinite);
const VIEWPORTS = WIDTHS?.length ? WIDTHS.map((w) => ALL_VIEWPORTS.find((v) => v.width === w) ?? { tag: `w${w}`, width: w, height: 900, scale: 1 }) : ALL_VIEWPORTS;

/**
 * [name, path, text that must appear]. Without a deployed FolioMarket the data
 * pages show the "not configured" state, and without QoreX the wallet pages
 * show the install prompt; the wait text accepts either honest state.
 */
const PAGES: Array<[string, string, RegExp]> = [
  ["home", "/", /Only the buyer can open it/],
  ["explore", "/explore", /Files for sale on Folio/],
  ["listing", "/l/1", /not configured|On chain/],
  ["listing-bad", "/l/abc", /This is not a listing link/],
  ["library", "/library", /Install QoreX|Connect your wallet|not configured/],
  ["viewer", "/view/1", /Install QoreX|Connect your wallet|not configured/],
  ["sell", "/sell", /Install QoreX|Connect your wallet|not configured/],
  ["dashboard", "/dashboard", /Install QoreX|Connect your wallet|not configured/],
  ["send", "/send", /Install QoreX|Connect your wallet|not configured/],
  ["inbox", "/inbox", /Install QoreX|Connect your wallet|not configured/],
  ["account", "/account", /Install QoreX|Connect your wallet|not configured/],
  ["arbiter", "/arbiter", /Install QoreX|Connect your wallet|not configured/],
  ["verify", "/verify", /without uploading it/],
  ["inspect-index", "/inspect", /every object, whether it is encrypted/],
  ["inspect", "/inspect/1", /What QoreChain and Folio's storage hold/],
  ["how-it-works", "/how-it-works", /Honest limits/],
  ["status", "/status", /QoreChain block/],
  ["notfound", "/no-such-page", /This page does not exist/],
];

/** Console noise that is not a defect of the page under test. */
const IGNORED_CONSOLE = [/Download the React DevTools/i, /\[vite\]/i];

async function settle(page: Page) {
  // Fonts and lazy route chunks; then give data probes (status page) time to answer.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(1500);
}

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const problems: string[] = [];
  try {
    for (const vp of VIEWPORTS) {
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.scale,
        reducedMotion: "reduce",
        colorScheme: "dark",
      });
      for (const [name, path, waitText] of PAGES) {
        if (ONLY && !ONLY.includes(name)) continue;
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on("console", (m: ConsoleMessage) => {
          if (m.type() === "error" && !IGNORED_CONSOLE.some((r) => r.test(m.text()))) errors.push(m.text());
        });
        page.on("pageerror", (e) => errors.push(`uncaught: ${String(e)}`));
        page.on("requestfailed", (r) => {
          // A navigation away cancels in-flight probes; anything else is a real failure.
          if (r.failure()?.errorText !== "net::ERR_ABORTED") errors.push(`request failed: ${r.url()} (${r.failure()?.errorText})`);
        });

        await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
        try {
          await page.getByText(waitText).first().waitFor({ timeout: 20_000 });
        } catch {
          problems.push(`${vp.tag} ${path}: text ${waitText} did not appear`);
        }
        await settle(page);

        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const offenders =
          overflow > 0
            ? await page.evaluate(() => {
                const limit = document.documentElement.clientWidth;
                return Array.from(document.querySelectorAll<HTMLElement>("body *"))
                  .filter((el) => el.getBoundingClientRect().right > limit + 0.5)
                  .slice(0, 5)
                  .map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 80));
              })
            : [];
        const h1 = await page.locator("h1").count();

        // Chromium cannot capture more than 16,384 device pixels in one image: long
        // pages at 2x would repeat their top. Capture those at CSS-pixel scale.
        const fullHeight = await page.evaluate(() => document.documentElement.scrollHeight);
        const scale = fullHeight * vp.scale > 16_000 ? "css" : "device";
        await page.screenshot({ path: join(SHOTS, `${vp.tag}-${name}.png`), fullPage: true, scale });
        if (overflow > 0) problems.push(`${vp.tag} ${path}: horizontal overflow ${overflow}px (${offenders.join(", ")})`);
        if (h1 !== 1) problems.push(`${vp.tag} ${path}: ${h1} <h1> elements (expected 1)`);
        for (const e of errors) problems.push(`${vp.tag} ${path}: ${e.slice(0, 300)}`);
        console.log(`${vp.tag} ${name.padEnd(14)} overflow ${overflow}px, ${errors.length} console errors`);
        await page.close();
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`\nScreenshots in ${SHOTS}`);
  if (problems.length) {
    console.log(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
