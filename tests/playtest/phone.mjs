import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = resolve('.');
const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
const pw = roots.map((r) => join(r, 'node_modules', 'playwright-core')).find(existsSync);
const { chromium } = createRequire(join(dir, 'package.json'))(pw);
const content = await import(pathToFileURL(join(dir, 'src', 'content.js')).href);
const rules = await import(pathToFileURL(join(dir, 'src', 'rules.js')).href);
const { project } = await import(pathToFileURL(join(dir, 'tools', 'board.mjs')).href);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  if (p === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now() })); return; }
  const f = join(dir, p); const parts = p.split('/');
  if (parts.some((x) => x.startsWith('.') || x === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0]) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const OUT = 'out/playtest/phone'; mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/log.txt`, '');
let st = rules.createState(content.JOURNEY[0]);
const words = st.words.map((w) => w.cells);
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
const W = 390, H = 844;
const ctx = await browser.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
page.on('pageerror', (e) => log('PAGEERROR ' + e.message.slice(0, 200)));
let n = 0;
const txt = () => page.evaluate(() => document.body.innerText).catch(() => '');
function log(s) { console.log(s); appendFileSync(`${OUT}/log.txt`, s + '\n'); }
async function snap(label) { const t = (await txt()).replace(/\n+/g, ' | ').slice(0, 600); log(`[${label}] ${t}`); await page.screenshot({ path: `${OUT}/${String(++n).padStart(2, '0')}.png` }).catch(() => {}); }
const waitText = async (t, ms = 60000) => { const ok = await page.waitForFunction((t) => document.body.innerText.includes(t), t, { timeout: ms }).then(() => true, () => false); if (!ok) log(`(never showed: ${t})`); await page.waitForTimeout(800); return ok; };
const key = async (k) => { await page.keyboard.down(k); await page.waitForTimeout(150); await page.keyboard.up(k); await page.waitForTimeout(1200); };
const touch = async (x, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }); await page.waitForTimeout(150); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(1500); };
const free = 1 - Math.min(0.3, 64 / H);
const tile = (c) => project(st.size, c[0], c[1], W, H, free);
async function swipe(a, b) {
  const [x1, y1] = tile(a), [x2, y2] = tile(b);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, id: 1 }] });
  for (let i = 1; i <= 10; i++) { await page.waitForTimeout(90); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * i / 10, y: y1 + (y2 - y1) * i / 10, id: 1 }] }); }
  await page.waitForTimeout(150); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(3500);
}

const dom = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => (e.innerText || e.getAttribute('aria-label') || '').trim() && e.children.length < 3).map((e) => { const r = e.getBoundingClientRect(); return { t: (e.getAttribute('aria-label') || e.innerText).trim().slice(0, 60), tag: e.tagName, role: e.getAttribute('role'), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) }; })).catch(() => []);
async function dumpDom(label) { log(`[dom ${label}] ` + JSON.stringify((await dom()).slice(0, 40))); }
async function tapText(t, fb) { const d = (await dom()).find((e) => e.t.includes(t) && e.w > 0 && e.h > 0); const p = d ?? fb; log(`tap '${t}' -> ${JSON.stringify(p)}${d ? ' (dom)' : ' (fallback)'}`); if (!p) return false; await touch(p.x, p.y); return true; }
log('# chrome ' + gpu + ' words ' + JSON.stringify(st.words.map((w) => w.word ?? w.text)));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => /Playing as/.test(document.body.innerText), null, { timeout: 90000 }).catch(() => log('no Playing as'));
await page.waitForTimeout(1500); await snap('title'); await dumpDom('title');
await tapText('Play', { x: 195, y: 300 }); await waitText('Journey'); await snap('setup'); await dumpDom('setup');
await tapText('Start', { x: 195, y: 700 }); await waitText('Trace a line'); await snap('tut'); await dumpDom('tut');
for (let i = 0; i < 6; i++) { if (!(await dom()).some((e) => e.t === 'Got it' && e.w > 0)) break; await tapText('Got it'); await page.waitForTimeout(1500); await snap('tutorial' + i); }
await page.waitForTimeout(2000); await snap('play'); await dumpDom('play');
const w0 = words[0];
await swipe(w0[0], [Math.min(st.size - 1, w0[0][0] + 1), Math.min(st.size - 1, w0[0][1] + 2)]); await snap('mistake1');
for (let i = 0; i < words.length; i++) { await swipe(words[i][0], words[i][words[i].length - 1]); await snap('word' + (i + 1)); }
await waitText('Board Complete', 60000); await snap('results'); await dumpDom('results');
await tapText('Next Level', { x: 195, y: 600 }); await page.waitForTimeout(4000); await snap('level2-start'); await dumpDom('l2');
st = rules.createState(content.JOURNEY[1]); const words2 = st.words.map((w) => w.cells);
for (let i = 0; i < words2.length; i++) { await swipe(words2[i][0], words2[i][words2[i].length - 1]); await snap('l2-word' + (i + 1)); }
await waitText('Board Complete', 60000); await snap('l2-results'); await dumpDom('l2-results');
await tapText('Next Level', { x: 195, y: 600 }); await page.waitForTimeout(4000); await snap('level3-start');
st = rules.createState(content.JOURNEY[2]); const words3 = st.words.map((w) => w.cells);
for (let i = 0; i < words3.length; i++) { await swipe(words3[i][0], words3[i][words3[i].length - 1]); await snap('l3-word' + (i + 1)); }
await waitText('Board Complete', 60000); await snap('l3-results'); await dumpDom('l3-results');
await tapText('Journey'); await waitText('Journey', 20000); await snap('journey'); await dumpDom('journey');
await tapText('4', { x: 195, y: 300 }); await page.waitForTimeout(3000); await snap('tap-level'); await dumpDom('tap-level');
await key('Escape'); await snap('back1'); await key('Escape'); await snap('back2'); await dumpDom('back2');
await tapText('Trail Book', { x: 195, y: 500 }); await waitText('Trail Book', 20000); await snap('book'); await dumpDom('book');
await close(); server.close();
