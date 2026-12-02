/**
 * demo-record.ts – record the Folio demo video scenes from the live site.
 *
 * Every browser scene hits https://folio-ruddy-rho.vercel.app.
 * Title cards come from demo/card.html rendered locally.
 * Frames go to demo/out/frames/<scene>/ as JPEG via CDP screencast.
 * demo/assemble.py edits them into the film.
 *
 *   pnpm --filter @folio/scripts exec -- tsx ../scripts/demo-record.ts [scene...]
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";

const BASE = process.env.DEMO_BASE ?? "https://folio-ruddy-rho.vercel.app";
const DEMO = resolve(import.meta.dirname, "..", "demo");
const OUT = join(DEMO, "out", "frames");
const VIEW = { width: 1600, height: 900 };
const SCALE = 1.2; // 1920 × 1080 device pixels

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Visible software cursor for headless recordings
const CURSOR = `
(() => {
  const add = () => {
    if (document.getElementById("demo-cursor") || !document.documentElement) return;
    const c = document.createElement("div");
    c.id = "demo-cursor";
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 10-7 1.3L8.6 20z" fill="#0f1d33" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position:"fixed", left:"0px", top:"0px", zIndex:2147483647, pointerEvents:"none",
      transform:"translate(-3px,-2px)", filter:"drop-shadow(0 2px 3px rgba(0,0,0,.35))" });
    document.documentElement.appendChild(c);
    const s = window.__cursor || { x: innerWidth * 0.6, y: innerHeight * 0.5 };
    window.__cursor = s;
    c.style.left = s.x + "px"; c.style.top = s.y + "px";
  };
  window.__cursorMove = (x, y, ms) => new Promise((done) => {
    add();
    const c = document.getElementById("demo-cursor");
    const s = window.__cursor; const x0=s.x, y0=s.y; const t0=performance.now();
    const step = (now) => {
      const k = Math.min(1,(now-t0)/ms); const e = k<0.5 ? 2*k*k : 1-Math.pow(-2*k+2,2)/2;
      s.x=x0+(x-x0)*e; s.y=y0+(y-y0)*e;
      c.style.left=s.x+"px"; c.style.top=s.y+"px";
      k<1 ? requestAnimationFrame(step) : done();
    };
    requestAnimationFrame(step);
  });
  window.__cursorClick = () => {
    const s=window.__cursor; const r=document.createElement("div");
    Object.assign(r.style,{position:"fixed",left:(s.x-18)+"px",top:(s.y-18)+"px",width:"36px",height:"36px",
      borderRadius:"50%",border:"2px solid #1d6fe8",zIndex:2147483646,pointerEvents:"none",
      transition:"transform 450ms ease,opacity 450ms ease",transform:"scale(.4)",opacity:"1"});
    document.documentElement.appendChild(r);
    requestAnimationFrame(()=>{ r.style.transform="scale(1.4)"; r.style.opacity="0"; });
    setTimeout(()=>r.remove(),500);
  };
  window.__smoothScroll = (to, ms) => new Promise((done) => {
    const y0=scrollY; const t0=performance.now();
    const step = (now) => {
      const k=Math.min(1,(now-t0)/ms); const e=k<0.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;
      scrollTo(0,y0+(to-y0)*e);
      k<1 ? requestAnimationFrame(step) : done();
    };
    requestAnimationFrame(step);
  });
  document.addEventListener("DOMContentLoaded",add);
})();
`;

declare global {
  interface Window {
    __cursorMove(x: number, y: number, ms: number): Promise<void>;
    __cursorClick(): void;
    __smoothScroll(to: number, ms: number): Promise<void>;
  }
}

async function point(page: Page, target: Locator, ms = 700) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("target not visible");
  await page.evaluate(([x, y, t]) => window.__cursorMove(x, y, t), [box.x + box.width / 2, box.y + box.height / 2, ms] as const);
}
async function click(page: Page, target: Locator, ms = 700) {
  await point(page, target, ms);
  await sleep(120);
  await page.evaluate(() => window.__cursorClick());
  await target.click();
}
async function scrollBy(page: Page, to: number, ms = 1400) {
  await page.evaluate(([t, d]) => window.__smoothScroll(t, d), [to, ms] as const);
}
async function scrollToText(page: Page, text: string, offset = 90, ms = 1400) {
  const box = await page.getByText(text, { exact: false }).first().boundingBox();
  if (!box) return;
  await page.evaluate(([y, t]) => window.__smoothScroll(scrollY + y, t), [box.y - offset, ms] as const);
}

class Recorder {
  private session?: CDPSession;
  private frames: Array<{ file: string; t: number }> = [];
  private marks: Array<{ start: number; end?: number }> = [];
  private dir = "";
  private n = 0;
  private t0 = 0;
  constructor(private page: Page) {}
  async start(scene: string) {
    this.dir = join(OUT, scene);
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    this.frames = []; this.marks = []; this.n = 0;
    this.t0 = Date.now() / 1000;
    this.session = await this.page.context().newCDPSession(this.page);
    this.session.on("Page.screencastFrame", (f) => {
      const file = `${String(this.n++).padStart(5, "0")}.jpg`;
      writeFileSync(join(this.dir, file), Buffer.from(f.data, "base64"));
      this.frames.push({ file, t: f.metadata.timestamp ?? Date.now() / 1000 });
      void this.session?.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined);
    });
    await this.session.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    await this.page.evaluate(() => window.scrollBy(0, 0));
  }
  fastStart() { this.marks.push({ start: Date.now() / 1000 }); }
  fastEnd() { const m = this.marks[this.marks.length - 1]; if (m && m.end === undefined) m.end = Date.now() / 1000; }
  async stop() {
    const end = Date.now() / 1000;
    await this.session?.send("Page.stopScreencast").catch(() => undefined);
    await this.session?.detach().catch(() => undefined);
    writeFileSync(join(this.dir, "meta.json"), JSON.stringify({ start: this.t0, end, frames: this.frames, fast: this.marks }, null, 1));
    console.log(`  ${this.frames.length} frames, ${(end - this.t0).toFixed(1)}s`);
  }
}

async function ctx(browser: Browser): Promise<BrowserContext> {
  const c = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SCALE });
  await c.addInitScript({ content: CURSOR });
  return c;
}
async function open(page: Page, url: string, waitText?: string) {
  await page.goto(url, { waitUntil: "networkidle", timeout: 90_000 });
  if (waitText) await page.getByText(waitText, { exact: false }).first().waitFor({ timeout: 30_000 }).catch(() => {});
  await sleep(1800);
}

const scenes: Record<string, (browser: Browser) => Promise<void>> = {

  async cards(browser) {
    const c = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await c.newPage();
    for (const card of ["intro", "outro"]) {
      await page.goto(`${pathToFileURL(join(DEMO, "card.html")).href}?card=${card}`, { waitUntil: "networkidle" });
      await sleep(600);
      await page.screenshot({ path: join(DEMO, "out", `card-${card}.png`) });
    }
    await c.close();
    console.log("  cards rendered");
  },

  async landing(browser) {
    const page = await (await ctx(browser)).newPage();
    const rec = new Recorder(page);
    await open(page, `${BASE}/`, "Only the buyer can open it");
    await rec.start("landing");
    await sleep(3200);
    // pan down to show the flow diagram
    await scrollBy(page, 680, 1800);
    await sleep(4800);
    // scroll to "Four steps" section
    await scrollBy(page, 1600, 1600);
    await sleep(6000);
    // scroll to security section
    await scrollBy(page, 2800, 1600);
    await sleep(4000);
    await rec.stop();
  },

  async howto(browser) {
    const page = await (await ctx(browser)).newPage();
    const rec = new Recorder(page);
    await open(page, `${BASE}/how-it-works`, "How Folio keeps");
    await rec.start("howto");
    await sleep(2800);
    await scrollBy(page, 500, 1600);
    await sleep(4000);
    await scrollBy(page, 1400, 1600);
    await sleep(5000);
    await scrollBy(page, 2600, 1600);
    await sleep(4800);
    await scrollBy(page, 4000, 1600);
    await sleep(4000);
    await rec.stop();
  },

  async sell(browser) {
    // Record the full sell flow: QoreX mock injects the demo seller wallet,
    // we upload a real PDF, fill the form, and click "Encrypt and list" to
    // show the encryption stepper running in the browser.
    const { createQorexMock } = await import("@qorechain/qorex-wallet-mock");
    const env = Object.fromEntries(
      (await import("node:fs")).readFileSync(join(DEMO, "..", ".env"), "utf8")
        .split(/\r?\n/).filter((l: string) => /^[A-Z0-9_]+=/.test(l))
        .map((l: string) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"(.*)"$/, "$1")]),
    );
    const mock = createQorexMock({ profile: "current", mnemonic: env.FOLIO_DEMO_SELLER_MNEMONIC, autoApprove: true });
    const c = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SCALE });
    await c.addInitScript({ content: mock.initScript() });
    await c.addInitScript({ content: CURSOR });
    const page = await c.newPage();
    const rec = new Recorder(page);

    // Navigate to sell page and wait for the connect gate
    await page.goto(`${BASE}/sell`, { waitUntil: "networkidle", timeout: 90_000 });
    await sleep(1800);

    // Click "Connect QoreX"
    const connectBtn = page.getByRole("button", { name: /connect qorex/i }).first();
    if (await connectBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await click(page, connectBtn);
      await sleep(2000);
    }
    await rec.start("sell");
    await sleep(1800);
    // Take a debug screenshot so we can see what's on screen
    await page.screenshot({ path: join(DEMO, "out", "debug-sell.jpg") });

    // Drop the PDF into the dropzone via file chooser
    const [fileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.locator("input[type='file']").first().click({ force: true }),
    ]);
    await fileChooser.setFiles(join(DEMO, "sample.pdf"));
    await sleep(2800);

    // Clear and re-fill the auto-populated title
    const titleInput = page.locator("input").first();
    await click(page, titleInput, 700);
    await titleInput.selectText();
    await titleInput.fill("CRYSTALS-Kyber Post-Quantum Research Paper");
    await sleep(700);

    // Scroll to the Price section (visible in debug screenshot)
    await scrollBy(page, 900, 1400);
    await sleep(2000);

    // Fill price — input with placeholder "0.00"
    const priceInput = page.locator("input[placeholder='0.00']").first();
    await click(page, priceInput, 700);
    await priceInput.fill("5");
    await sleep(600);

    // The dispute window default is 3 days, which requires an arbiter.
    // Fill the arbiter with the E2E buyer address (a trusted third party).
    await scrollBy(page, 600, 1200);
    await sleep(1200);
    const arbiterInput = page.locator("input[placeholder*='qor1'], input[placeholder*='qor']").first();
    if (await arbiterInput.count() > 0) {
      await click(page, arbiterInput, 700);
      await arbiterInput.fill("qor1at4vldylyw3g7ewv9r2622gxnvrclcft9yq98e");
      await sleep(500);
    }

    // The "Encrypt and list" button is in the sticky Summary sidebar
    // Scroll back to top to show the full form then Summary
    await scrollBy(page, 0, 800);
    await sleep(2200);

    // Take a screenshot to confirm form is valid
    await page.screenshot({ path: join(DEMO, "out", "debug-sell-ready.jpg") });

    // Click "Encrypt and list" — wait for it to be enabled
    const encryptBtn = page.getByRole("button", { name: /encrypt and list/i }).first();
    await encryptBtn.scrollIntoViewIfNeeded();
    await sleep(600);
    // Wait up to 10s for the button to become enabled (validation may take a tick)
    await page.waitForFunction(
      () => !document.querySelector('button[type="submit"]')?.hasAttribute("disabled"),
      { timeout: 10_000 }
    ).catch(() => {});
    await encryptBtn.click({ force: false, timeout: 15_000 });
    // Record the encryption stepper running in the browser
    await sleep(14000);
    await page.screenshot({ path: join(DEMO, "out", "debug-sell-encrypt.jpg") });

    // Scroll down to see the summary
    await scrollBy(page, 500, 1400);
    await sleep(2800);
    await scrollBy(page, 1000, 1400);
    await sleep(2400);

    // Click "Encrypt and list"
    const publishBtn = page.getByRole("button", { name: /encrypt and list/i }).first();
    if (await publishBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await click(page, publishBtn, 800);
      // Watch the encrypt stepper run (the real encryptFile runs in the browser)
      await sleep(8000);
    }
    await rec.stop();
    await c.close();
  },

  async explore(browser) {
    const page = await (await ctx(browser)).newPage();
    const rec = new Recorder(page);
    await open(page, `${BASE}/explore`, "Files for sale");
    await rec.start("explore");
    await sleep(3000);
    await point(page, page.locator("input").first(), 900);
    await sleep(1400);
    await point(page, page.locator("select, [role='combobox']").first(), 700);
    await sleep(2200);
    await rec.stop();
  },

  async howsecure(browser) {
    const page = await (await ctx(browser)).newPage();
    const rec = new Recorder(page);
    await open(page, `${BASE}/how-it-works`, "How Folio keeps");
    // scroll straight to cryptography section
    await scrollBy(page, 5000, 100);
    await sleep(600);
    await rec.start("howsecure");
    await sleep(2200);
    await scrollBy(page, 5600, 1400);
    await sleep(5000);
    await scrollBy(page, 6400, 1400);
    await sleep(4800);
    await rec.stop();
  },

  async verify(browser) {
    const page = await (await ctx(browser)).newPage();
    const rec = new Recorder(page);
    await open(page, `${BASE}/verify`, "What is checked");
    await rec.start("verify");
    await sleep(2200);
    await scrollBy(page, 400, 1400);
    await sleep(5000);
    await scrollBy(page, 900, 1400);
    await sleep(4000);
    await rec.stop();
  },
};

async function main() {
  const wanted = process.argv.slice(2);
  const order = wanted.length ? wanted : ["cards", "landing", "howto", "sell", "explore", "howsecure", "verify"];
  mkdirSync(join(DEMO, "out"), { recursive: true });
  console.log(`Recording ${order.join(", ")} against ${BASE}`);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    for (const s of order) {
      console.log(`scene: ${s}`);
      if (!scenes[s]) throw new Error(`unknown scene: ${s}`);
      await scenes[s](browser);
    }
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error("demo recording failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
