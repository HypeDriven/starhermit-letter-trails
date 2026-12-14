// Casual 2-minute playtest: title -> Play -> tutorial -> level 1 (keyboard) -> results -> Next -> Trail Book.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = resolve('.');
const OUT = 'out/playtest/casual'; mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/log.txt`, '');
const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
const pw = roots.map((r) => join(r, 'node_modules', 'playwright-core')).find(existsSync);
const { chromium } = createRequire(join(dir, 'package.json'))(pw);
const { project } = await import(pathToFileURL(join(dir, 'tools', 'board.mjs')).href);
const content = await import(pathToFileURL(join(dir, 'src', 'content.js')).href);
const rules = await import(pathToFileURL(join(dir, 'src', 'rules.js')).href);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  if (p === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const f = join(dir, p);
  if (p.split('/').some((x) => x.startsWith('.') || x === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(p.split('/')[0]) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.on('pageerror', (e) => log('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') log('CONSOLE-ERR ' + m.text().slice(0, 200)); });
let n = 0;
function log(s) { console.log(s); appendFileSync(`${OUT}/log.txt`, s + '\n'); }
const text = () => page.evaluate(() => document.body.innerText).catch(() => '');
async function snap(label) {
  const t = (await text()).replace(/\n+/g, ' | ').slice(0, 900);
  log(`[${String(n).padStart(2, '0')} ${label}] ${t}`);
  await page.screenshot({ path: `${OUT}/${String(n++).padStart(2, '0')}.png` }).catch(() => {});
}
const has = (t, to = 60000) => page.waitForFunction((x) => document.body.innerText.includes(x), t, { timeout: to }).then(() => true, () => { log(`(never showed: ${t})`); return false; });
const key = async (k, w = 800) => { await page.keyboard.down(k); await page.waitForTimeout(120); await page.keyboard.up(k); await page.waitForTimeout(w); };
log('# chrome on ' + gpu);
await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => /Playing as/.test(document.body.innerText), null, { timeout: 90000 }).catch(() => log('(no Playing as)'));
await page.waitForTimeout(1500);
await snap('title');
await key('Enter'); await has('Journey'); await snap('setup');
await key('Enter'); await has('Trace a line'); await snap('tutorial1');
for (const t of ['Words run both ways', 'Eight directions', 'Clean streaks']) { await key('Enter'); await has(t); }
await key('Enter');
await page.waitForFunction(() => !document.body.innerText.includes('Clean streaks'), null, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(2000); await snap('board');


let carry=[0,0];
async function lastCursor() {
  const t = await text(); const m = [...t.matchAll(/Cell \w+, row (\d+), column (\d+)/g)].pop();
  return m ? [+m[1] - 1, +m[2] - 1] : null;
}
async function mouseDrag(st, cells) {
  const W = 1440, H = 900;
  const [x1, y1] = project(st.size, cells[0][0], cells[0][1], W, H, 1), [x2, y2] = project(st.size, cells.at(-1)[0], cells.at(-1)[1], W, H, 1);
  await page.mouse.move(x1, y1); await page.waitForTimeout(500); await page.mouse.down(); await page.waitForTimeout(500);
  for (let i = 1; i <= 10; i++) { await page.mouse.move(x1 + (x2 - x1) * i / 10, y1 + (y2 - y1) * i / 10); await page.waitForTimeout(150); }
  await page.waitForTimeout(500); await page.mouse.up(); await page.waitForTimeout(1500);
}
const foundCount = async () => ((await text()).match(/Found [^!]*!/g) || []).length;
const done = async () => /Board Complete|Next Level|Level Complete/.test(await text());
const prog = async () => { const m = (await text()).match(/(\d+) of (\d+)\n/); return m ? +m[1] : -1; };
async function playLevel(idx) {
  const st = rules.createState(content.JOURNEY[idx]);
  await page.waitForTimeout(8000); await snap(`L${idx+1} board settled`);
  let mouseOk = 0, kbd = 0, n0 = 0;
  const kk = async (k, w2) => { await page.keyboard.down(k); await page.waitForTimeout(250); await page.keyboard.up(k); await page.waitForTimeout(w2); };
  for (const w of st.words) {
    if (await done()) break;
    const before = await prog();
    await mouseDrag(st, w.cells);
    let now = await prog();
    if (now > before || await done()) { mouseOk++; log(`mouse ok ${w.word}`); }
    else {
      log(`mouse missed ${w.word} (${before}->${now}); keyboard`);
      // resync: nudge once and read the announced cell
      await kk('ArrowDown', 1500); const raw = await lastCursor(); log('resync raw(-1 applied) ' + JSON.stringify(raw));
      let cur = raw ? [raw[0], raw[1]] : carry;
      const go = async (to) => {
        while (cur[0] !== to[0]) { const d = to[0] > cur[0]; await kk(d ? 'ArrowDown' : 'ArrowUp', 1000); cur = [cur[0] + (d ? 1 : -1), cur[1]]; }
        while (cur[1] !== to[1]) { const d = to[1] > cur[1]; await kk(d ? 'ArrowRight' : 'ArrowLeft', 1000); cur = [cur[0], cur[1] + (d ? 1 : -1)]; }
      };
      await go(w.cells[0]); await kk('Enter', 1000); await go(w.cells.at(-1)); await kk('Enter', 2000); carry = cur;
      now = await prog(); log(`keyboard ${w.word}: ${before}->${now}`); if (now > before) kbd++;
    }
    await snap(`L${idx+1} ${w.word}`);
  }
  log(`L${idx+1}: mouse ok ${mouseOk}, keyboard ${kbd}`);
  await page.waitForTimeout(5000); await snap(`L${idx+1} results`);
}
async function nextLevel() {
  await key('Enter', 1500);
  await page.waitForFunction(() => !document.body.innerText.includes('Board Complete'), null, { timeout: 60000 }).catch(() => log('(results never left)'));
  await page.waitForTimeout(3000); await snap('after Enter');
  for (let i = 0; i < 4 && !/Find |Words/.test(await text()) ; i++) { await key('Enter', 2000); await snap('extra Enter'); }
}
await playLevel(0);
await nextLevel(); await playLevel(1);
await nextLevel(); await playLevel(2);
// back to title: Escape / Menu
await key('Escape', 3000); await snap('esc1');
for (let i = 0; i < 4 && !/Trail Book/.test(await text()); i++) { await key('Escape', 3000); await snap('esc'); }
for (let i = 0; i < 6; i++) {
  const f = await page.evaluate(() => document.activeElement?.innerText || document.activeElement?.getAttribute?.('aria-label') || '');
  log('focus: ' + f); if (/Trail Book/i.test(f)) break; await key('Tab', 1000);
}
await key('Enter', 500); await has('Trail Book', 20000); await page.waitForTimeout(3000); await snap('trailbook');
await key('Escape', 3000); await snap('back');
log('DONE');
await close(); server.close();
