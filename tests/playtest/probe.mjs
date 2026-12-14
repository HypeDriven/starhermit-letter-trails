// Probe: does the web build draw at all on this machine's Chrome? Prints console, canvas facts, shots.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
const dir = resolve('.');
const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
const pw = roots.map((r) => join(r, 'node_modules', 'playwright-core')).find(existsSync);
const { chromium } = createRequire(join(dir, 'package.json'))(pw);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg' };
const server = createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  if (p === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now() })); return; }
  const f = join(dir, p);
  if (p.split('/').some((x) => x.startsWith('.') || x === '..') || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log('# chrome on', gpu);
const base = `http://127.0.0.1:${server.address().port}/`;
mkdirSync('out/probe', { recursive: true });
for (const q of ['', '?webgl2']) {
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
  await page.goto(base + q, { waitUntil: 'load' });
  for (const wait of [20000, 40000]) {
    await page.waitForTimeout(wait);
    const raf = await page.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; performance.now() - t < 3000 ? requestAnimationFrame(f) : r(n); }; requestAnimationFrame(f); }));
    const name = `${q ? 'gl2' : 'gpu'}-${wait / 1000}`;
    await page.screenshot({ path: `out/probe/${name}.png` });
    const px = await page.evaluate(() => { const c = document.querySelector('canvas'); return c ? [c.width, c.height] : null; });
    console.log(name, 'raf frames in 3s:', raf, 'canvas', JSON.stringify(px), 'text:', (await page.evaluate(() => document.body.innerText)).slice(0, 40).replace(/\n/g, '|'));
  }
  await page.close();
}
await close(); server.close();
