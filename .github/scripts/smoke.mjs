/* Loads each page in a real browser and checks it came up.
 *
 * The pages call Supabase on load. CI has no backend, so those requests fail
 * by design - the assertions below deliberately ignore anything cross-origin
 * and look only at whether the page's own assets loaded and its own scripts
 * ran. A failed RPC is expected here; a missing stylesheet is not.
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.cwd();
const PORT = 8765;
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };

const server = createServer((req, res) => {
  const path = join(ROOT, decodeURIComponent(req.url.split("?")[0]));
  if (!path.startsWith(ROOT) || !existsSync(path)) { res.writeHead(404); return res.end("nope"); }
  res.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
  res.end(readFileSync(path));
});
await new Promise((r) => server.listen(PORT, r));

// CI lets Playwright manage the browser. CHROMIUM_PATH is for running this
// locally against a Chromium you already have.
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}
);
let failures = 0;
const fail = (m) => { console.error(`FAIL ${m}`); failures++; };

/* staff.html and admin.html bounce to index.html when no session is in
   localStorage, so without seeding one this loop would just load the login
   page three times and assert nothing. The seeded value only has to satisfy
   the client-side check in each page's init. */
const SESSION = { success: true, id: "00000000-0000-0000-0000-000000000000", full_name: "CI", role: "manager" };
const PAGES = [
  { name: "index.html", seed: null },
  { name: "staff.html", seed: "magpms_staff" },
  { name: "admin.html", seed: "magpms_admin" },
];

for (const { name, seed } of PAGES) {
  const page = await browser.newPage();
  const localBad = [];
  const pageErrors = [];

  if (seed) {
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      [seed, JSON.stringify(SESSION)]
    );
  }

  page.on("response", (r) => {
    if (r.url().includes(`127.0.0.1:${PORT}`) && r.status() >= 400) {
      localBad.push(`${r.status()} ${r.url()}`);
    }
  });
  // Uncaught exceptions in page scripts. Failed fetches surface as console
  // errors, not here, so this stays quiet when only the backend is missing.
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto(`http://127.0.0.1:${PORT}/${name}`, { waitUntil: "load" });
  // Give a redirect, if one is coming, time to happen before asserting.
  await page.waitForTimeout(500);

  console.log(`\n${name}`);

  // Guards the seeding above: if a page bounced to the login screen, every
  // assertion below would be measuring index.html instead.
  const landed = new URL(page.url()).pathname.replace(/^\//, "");
  if (landed === name) console.log("  ok  stayed on page");
  else fail(`${name}: redirected to ${landed}`);

  if (seed) {
    const appShown = await page.evaluate(() => {
      const a = document.getElementById("app");
      return a ? getComputedStyle(a).display : null;
    });
    if (appShown === "block") console.log("  ok  app rendered");
    else fail(`${name}: #app display is ${appShown}, expected block`);
  }

  // stylesheet applied: --bg resolves to the dark theme background
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  if (bg === "rgb(8, 12, 20)") console.log("  ok  styles.css applied");
  else fail(`${name}: body background is ${bg}, expected rgb(8, 12, 20)`);

  // ui.js ran and published its globals
  const globals = await page.evaluate(() => ["esc", "go", "toggleMenu", "loadFailed", "UI"]
    .filter((k) => typeof window[k] === "undefined"));
  if (globals.length === 0) console.log("  ok  ui.js globals present");
  else fail(`${name}: ui.js did not publish ${globals.join(", ")}`);

  // esc() covers the characters that broke the inline handlers
  const escaped = await page.evaluate(() => window.esc?.(`a'b"c<d>e&f`));
  if (escaped === "a&#39;b&quot;c&lt;d&gt;e&amp;f") console.log("  ok  esc() encodes quotes and angle brackets");
  else fail(`${name}: esc() returned ${JSON.stringify(escaped)}`);

  if (localBad.length === 0) console.log("  ok  all same-origin assets 200");
  else fail(`${name}: ${localBad.join(", ")}`);

  if (pageErrors.length === 0) console.log("  ok  no uncaught page errors");
  else fail(`${name}: uncaught ${pageErrors.join(" | ")}`);

  await page.close();
}

await browser.close();
server.close();

console.log(failures === 0 ? "\nSmoke test passed." : `\n${failures} assertion(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
