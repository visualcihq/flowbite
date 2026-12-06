// Screenshots of every component page of the docs, light and dark, for VisualCI.
// Usage: node tests/visualci/screenshots.mjs <built site dir> <out dir>
// The site is built with baseURL https://flowbite.com/docs/, so it's served under /docs/.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile, readdir, mkdir, stat } from "node:fs/promises";
import { join, extname, resolve } from "node:path";

const root = resolve(process.argv[2] || "public");
const out = resolve(process.argv[3] || "visualci-out");
const only = process.env.PAGES ? process.env.PAGES.split(",") : null;
// Left out: pages that move on their own (carousel slides, video).
const SKIP = new Set(["carousel", "video"]);

const pages = (await readdir(join(root, "components"), { withFileTypes: true }))
  .filter((d) => d.isDirectory() && !SKIP.has(d.name))
  .map((d) => d.name)
  .filter((name) => !only || only.includes(name))
  .sort();

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ico": "image/x-icon" };

const server = createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/docs/, "");
  let path = join(root, pathname);
  try {
    if ((await stat(path)).isDirectory()) path = join(path, "index.html");
    const body = await readFile(path);
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const failures = [];
for (const scheme of ["light", "dark"]) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: scheme,
    reducedMotion: "reduce",
    timezoneId: "UTC",
    locale: "en-US",
  });
  // Only the local site: fonts and images from other hosts would make runs differ.
  await context.route(/^https?:\/\//, (route) =>
    route.request().url().startsWith(base) ? route.continue() : route.abort()
  );
  const page = await context.newPage();
  // Datepickers and timestamps show "today": pin it.
  await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
  for (const name of pages) {
    try {
      await page.goto(`${base}/docs/components/${name}/`, { waitUntil: "load" });
      // No motion; the sticky navbar stays at the top instead of covering the
      // content; the code under each example is left out (it's text, and it
      // would make each page several times taller).
      await page.addStyleTag({
        content: [
          "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
          ".sticky,.fixed{position:static!important}",
          ".code-syntax-wrapper{display:none!important}",
        ].join("\n"),
      });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.evaluate(async () => {
        await Promise.all([...document.images].map((img) => img.decode().catch(() => {})));
      });
      // Some examples focus an input on load, but not always in time.
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(500);
      const main = page.locator("#mainContent");
      await main.screenshot({ path: join(out, `${name}-${scheme}.png`), animations: "disabled" });
      console.log(`ok ${name}-${scheme}`);
    } catch (e) {
      failures.push(`${name}-${scheme}: ${e.message.split("\n")[0]}`);
    }
  }
  await context.close();
}
await browser.close();
server.close();
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
