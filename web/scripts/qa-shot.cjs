// Temporary: screenshot the QA gallery (deleted after review).
const { chromium } = require("playwright-core");
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  for (const [w, tag] of [[1440, "d"], [390, "m"]]) {
    const page = await browser.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto("http://localhost:5173/qa.html", { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const offenders = await page.evaluate(() => {
      const limit = document.documentElement.clientWidth;
      return Array.from(document.querySelectorAll("body *")).filter((el) => el.getBoundingClientRect().right > limit + 0.5).slice(0, 8).map((el) => el.tagName + "." + el.className);
    });
    await page.screenshot({ path: `ui-shots/qa-${tag}.png`, fullPage: true });
    console.log(tag, "overflow", overflow, offenders, errors);
    await page.close();
  }
  await browser.close();
})();
