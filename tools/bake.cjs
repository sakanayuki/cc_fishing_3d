// Bakes the prepared fish into public/fish/ (run after adding or changing fish):
//   npx vite --port 5179 &   node tools/bake.cjs
// Source models stay in assets/fish/ and are not deployed.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error(e));
  await page.goto("http://localhost:5179/tools/bake.html");
  await page.waitForFunction(() => window.__baked, null, { timeout: 600000 });
  const baked = await page.evaluate(() => window.__baked);
  const src = path.join(__dirname, "..", "assets", "fish");
  const dir = path.join(__dirname, "..", "public", "fish");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, b] of Object.entries(baked)) {
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(b.meta));
    // gzip: the browser unpacks it with DecompressionStream
    fs.writeFileSync(path.join(dir, `${id}.geo`), zlib.gzipSync(Buffer.from(b.bin, "base64"), { level: 9 }));
    fs.writeFileSync(path.join(dir, `${id}_map.webp`), Buffer.from(b.map.split(",")[1], "base64"));
    for (const f of Object.values(b.meta.photos ?? {})) {
      if (typeof f === "string" && f !== "blank") fs.copyFileSync(path.join(src, f), path.join(dir, f));
    }
  }
  console.log(`baked ${Object.keys(baked).length} fish`);
  await browser.close();
})();
