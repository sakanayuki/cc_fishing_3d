// Renders public/thumbs/<id>.webp from the 3D models (run once after adding fish):
//   npx vite --port 5179 &   node tools/make-thumbs.cjs
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("http://localhost:5179/tools/thumbs.html");
  await page.waitForFunction(() => window.__thumbs, null, { timeout: 300000 });
  const thumbs = await page.evaluate(() => window.__thumbs);
  const dir = path.join(__dirname, "..", "public", "thumbs");
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, url] of Object.entries(thumbs)) {
    fs.writeFileSync(path.join(dir, `${id}.webp`), Buffer.from(url.split(",")[1], "base64"));
  }
  console.log(`wrote ${Object.keys(thumbs).length} thumbnails`);
  await browser.close();
})();
