// Desktop playtest: real mouse drags + keyboard + menus. Text layer is the eyes.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = resolve('.');
const OUT = 'out/playtest/desktop'; mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/log.txt`, '');
const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
const pw = roots.map((r) => join(r, 'node_modules', 'playwright-core')).find(existsSync);
const { chromium } = createRequire(join(dir, 'package.json'))(pw);
const content = await import(pathToFileURL(join(dir, 'src/content.js')).href);
const rules = await import(pathToFileURL(join(dir, 'src/rules.js')).href);
const { project } = await import(pathToFileURL(join(dir, 'tools/board.mjs')).href);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (p === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now() })); return; }
  const f = join(dir, p);
  if (p.split('/').some((x) => x.startsWith('.') || x === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(p.split('/')[0]) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const st = rules.createState(content.JOURNEY[0]);
const words = st.words.map((w) => w.cells);
const names = st.words.map((w) => w.word ?? w.text ?? '?');
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
const W = 1440, H = 900;
const page = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage();
page.on('pageerror', (e) => log('pageerror ' + e.message.slice(0, 200)));
let n = 0;
const txt = () => page.evaluate(() => document.body.innerText).catch(() => '');
function log(s) { console.log(s); appendFileSync(`${OUT}/log.txt`, s + '\n'); }
async function look(label) {
  const t = (await txt()).replace(/\n+/g, ' | ');
  log(`[${label}] ${t.slice(0, 600)}`);
  await page.screenshot({ path: `${OUT}/${String(n++).padStart(2, '0')}.png` }).catch(() => {});
  return t;
}
const key = async (k) => { await page.keyboard.down(k); await page.waitForTimeout(250); await page.keyboard.up(k); await page.waitForTimeout(1000); };
const text = async (t, ms = 60000) => { const ok = await page.waitForFunction((x) => document.body.innerText.includes(x), t, { timeout: ms }).then(() => true, () => false); await page.waitForTimeout(800); return ok; };
let SZ = st.size;
const tile = (c) => project(SZ, c[0], c[1], W, H, 1);
const click = async (label) => { // click a real button via its DOM text layer if present, else Tab/Enter fallback
  const loc = page.getByText(label, { exact: false }).first();
  if (await loc.count()) { await loc.click({ timeout: 5000 }).catch(() => {}); } await page.waitForTimeout(1000);
};
async function mouseDrag(cells, o) {
  const [x1, y1] = tile(cells[0]), [x2, y2] = tile(cells[cells.length - 1]);
  for (let i = 0; i < (o.pre ?? 0); i++) { await page.mouse.move(x1 + i % 2, y1); await page.waitForTimeout(300); }
  await page.mouse.move(x1, y1, { steps: 3 }); await page.waitForTimeout(o.settle ?? 500);
  await page.mouse.down(); await page.waitForTimeout(o.afterDown ?? 500);
  const steps = o.steps ?? 10;
  for (let i = 1; i <= steps; i++) { await page.mouse.move(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps); await page.waitForTimeout(o.stepMs ?? 150); }
  await page.waitForTimeout(o.hold ?? 500);
  const mid = (await txt()).replace(/\n+/g, ' | ');
  await page.mouse.up(); await page.waitForTimeout(1500);
  return mid;
}
const found = async () => { const t = await txt(); return (t.match(/Found [A-Z]+!?[^|\n]*/g) || []).slice(-2).join(' ; ') + ' || ' + (t.match(/\d+ of \d+/g) || []).join(','); };

await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => /Playing as/.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(1500);
await look('title');
await key('Enter'); await text('Journey — Level 1'); await look('setup');
await key('Enter'); await text('Trace a line'); await look('tutorial');
for (const t of ['Words run both ways', 'Eight directions', 'Clean streaks']) { await key('Enter'); await text(t); }
await key('Enter'); await text('Find 4 words', 90000); await page.waitForTimeout(3000); await look('play');
log('words: ' + JSON.stringify(names) + ' cells0=' + JSON.stringify(words[0]) + ' px ' + JSON.stringify(words[0].map(tile)));

// Mouse drag experiments on word 0 and onward with escalating patience.
const variants = [
  { name: 'slow', o: { settle: 1500, afterDown: 2500, steps: 20, stepMs: 400, hold: 2000 } },
  { name: 'premoves+slow', o: { pre: 6, settle: 1000, afterDown: 3000, steps: 12, stepMs: 600, hold: 2500 } },
  { name: 'very-slow-8steps', o: { settle: 2000, afterDown: 4000, steps: 8, stepMs: 1500, hold: 3000 } },
];
let wi = 0, mouseWorks = false;
for (const v of variants) {
  if (wi >= words.length) break;
  const mid = await mouseDrag(words[wi], v.o);
  const f = await found();
  const t = await txt();
  log(`MOUSE ${v.name} word ${names[wi]}: during='${mid.slice(-200)}' after='${f}' invalidMsgs=${(t.match(/not on the word list/g) || []).length}`);
  await look('after-mouse-' + v.name);
  if (/Found/.test(f) && f.includes(String(names[wi]).toUpperCase())) { mouseWorks = true; wi++; }
}
log('MOUSE DRAG WORKS: ' + mouseWorks);

// ---- Extended phases ----
const clickText = async (label, o = {}) => {
  const loc = page.getByText(label, { exact: o.exact ?? true }).first();
  const ok = (await loc.count()) > 0;
  if (ok) await loc.click({ timeout: 8000 }).catch((e) => log('click fail ' + label + ' ' + e.message.slice(0, 80)));
  else log('NO ELEMENT with text ' + label);
  await page.waitForTimeout(1500); return ok;
};
let cur = [0, 0];
const go = async (to) => {
  for (let i = 0; i < Math.abs(to[0] - cur[0]); i++) await key(to[0] > cur[0] ? 'ArrowDown' : 'ArrowUp');
  for (let i = 0; i < Math.abs(to[1] - cur[1]); i++) await key(to[1] > cur[1] ? 'ArrowRight' : 'ArrowLeft');
  cur = to;
};
async function solve(def, label, skip = 0) {
  const s = rules.createState(def); SZ = s.size;
  log(`${label}: ${s.size}x${s.size} words=${JSON.stringify(s.words.map((w) => w.word ?? w.text))}`);
  for (let i = skip; i < s.words.length; i++) {
    const nm = String(s.words[i].word ?? s.words[i].text).toUpperCase();
    for (let tr = 0; tr < 3; tr++) {
      await mouseDrag(s.words[i].cells, { pre: 6, settle: 1000, afterDown: 3000, steps: 12, stepMs: 600, hold: 2500 });
      const f = await found(); log(`${label} drag ${nm} try${tr}: ${f}`);
      if (f.includes('Found ' + nm)) break;
    }
    if (/Total|Complete/.test(await txt())) break;
  }
}
const mark = async (l) => log(`[${l}] ${(await txt()).replace(/\n+/g, ' | ').slice(0, 900)}`);

// Level 1: wrong guess by mouse then finish.
await solve(content.JOURNEY[0], 'L1', wi);
await page.waitForTimeout(6000); await mark('results-L1');
for (const [x, y] of [[720, 650], [720, 720], [720, 780], [720, 840], [900, 780], [540, 780]]) {
  await page.mouse.move(x, y, { steps: 3 }); await page.waitForTimeout(600); await page.mouse.down(); await page.waitForTimeout(200); await page.mouse.up(); await page.waitForTimeout(4000);
  await mark(`click ${x},${y}`);
  if (/Level 2|Start/.test(await txt()) && !/Board Complete/.test(await txt())) break;
}
for (let i = 0; i < 4; i++) { await key('Tab'); await key('Enter'); await mark('tab-enter-' + i); }
await look('end');
await close(); server.close();
