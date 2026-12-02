// End-to-end check of a deployed FitLedger, the way a judge would use it, in a brand-new
// Chrome profile (no cookies, no cache). Uses the Chrome DevTools Protocol directly.
//
// Usage: node scripts/check-live.mjs [url] [--screenshots docs/screenshots]
// Needs Google Chrome installed (CHROME_PATH overrides the default macOS path).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'https://cagandemircioglu2010-hash.github.io/fitledger/';
const shotIdx = process.argv.indexOf('--screenshots');
const shotDir = shotIdx > 0 ? process.argv[shotIdx + 1] : null;
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const root = fileURLToPath(new URL('..', import.meta.url));
const profile = mkdtempSync(join(tmpdir(), 'fitledger-check-'));
const port = 9300 + Math.floor(Math.random() * 500);

const chrome = spawn(chromePath, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1366,900', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

const ws = new WebSocket(await connect());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    consoleErrors.push(`${msg.params.entry.text} ${msg.params.entry.url || ''}`);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const text = (id) => evaluate(`document.getElementById(${JSON.stringify(id)}).textContent.replace(/\\s+/g, ' ').trim()`);
async function screenshot(name, fullPage = false) {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  const params = { format: 'png', captureBeyondViewport: fullPage };
  if (fullPage) {
    const h = await evaluate('document.documentElement.scrollHeight');
    const w = await evaluate('document.documentElement.clientWidth');
    params.clip = { x: 0, y: 0, width: w, height: h, scale: 1 };
  }
  const { data } = await send('Page.captureScreenshot', params);
  writeFileSync(join(shotDir, name), Buffer.from(data, 'base64'));
  console.log(`      saved ${join(shotDir, name)}`);
}

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 2, mobile: false });

  // 1. First screen: the example loads with no setup.
  await send('Page.navigate', { url });
  await sleep(3500);
  const version = await evaluate(`fetch('version.json', {cache: 'no-store'}).then(r => r.json())`);
  const footer = await text('version');
  check('page shows the deployed commit', footer.includes(version.commit.slice(0, 7)), `commit ${version.commit}`);
  const fit = await text('fit-summary');
  check('example loads with a fitted result', /g = 10\.11 ± 0\.24/.test(fit), fit.slice(0, 40));
  const cmp = await text('compare');
  check('flagged run 20 is compared automatically', /run 20/.test(cmp) && /9\.808 ± 0\.066/.test(cmp), cmp.match(/g \(m\/s²\)[^a-z]+/)?.[0]);
  check('flag gives a concrete reason', /standard errors below the line fitted to the other points/.test(cmp));
  check('reference value hidden before a decision', /Reference value: hidden/.test(await text('final')));
  await screenshot('desktop-first-screen.png');

  // 2. Decision and reveal.
  await evaluate(`(() => { document.getElementById('dec-exclude').click(); document.getElementById('dec-reason').value = 'Lab notebook: lost count on run 20; probably timed 9 swings.'; document.getElementById('dec-save').click(); })()`);
  await sleep(400);
  const fin = await text('final');
  check('decision recorded with reason', /run 20: excluded/.test(fin) && /lost count/.test(fin));
  check('final result uses the decision', /Final result: g = 9\.808 ± 0\.066/.test(fin));
  check('reference revealed after the decision', /Reference g = 9\.81/.test(fin));
  check('answer key revealed in the banner', /planted error is run 20/.test(await text('banner')));
  await evaluate(`document.getElementById('compare-card').scrollIntoView({block: 'start'})`);
  await sleep(200);
  await screenshot('desktop-decision.png');

  // 3. Exports (captured in the page instead of saved to disk).
  await evaluate(`(() => {
    window.__dl = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => { window.__last = b; return create(b); };
    HTMLAnchorElement.prototype.click = function () { window.__dl.push({ name: this.download, blob: window.__last }); };
    document.getElementById('export-record').click();
    document.getElementById('export-original').click();
    document.getElementById('export-png').click();
  })()`);
  await sleep(2500);
  const exports = await evaluate(`(async () => {
    const out = {};
    for (const d of window.__dl) {
      if (d.blob.type.startsWith('image/')) { const b = await createImageBitmap(d.blob); out.png = { name: d.name, w: b.width, h: b.height, size: d.blob.size }; }
      else if (d.name.endsWith('.md')) out.record = await d.blob.text();
      else {
        const a = new Uint8Array(await d.blob.arrayBuffer());
        const o = new Uint8Array(await (await fetch('examples/pendulum-planted.csv', {cache: 'no-store'})).arrayBuffer());
        out.original = { name: d.name, identical: a.length === o.length && a.every((v, i) => v === o[i]), bytes: a.length };
      }
    }
    if (window.__dl.find(d => d.blob.type.startsWith('image/'))) {
      const b = window.__dl.find(d => d.blob.type.startsWith('image/')).blob;
      out.pngData = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
    }
    return out;
  })()`);
  check('PNG chart export', exports.png && exports.png.w >= 1800, exports.png && `${exports.png.w}×${exports.png.h}, ${exports.png.size} bytes`);
  check('record export has fingerprint, decision, final result and commit',
    /SHA-256 of the exact bytes: `[0-9a-f]{64}`/.test(exports.record) && /excluded from the final result/.test(exports.record) &&
    /Final result:\*\* g = 9\.808 ± 0\.066/.test(exports.record) && exports.record.includes(version.commit.slice(0, 7)));
  check('original data exported byte-for-byte', exports.original?.identical, `${exports.original?.bytes} bytes`);
  if (shotDir && exports.pngData) {
    writeFileSync(join(shotDir, 'exported-chart.png'), Buffer.from(exports.pngData.split(',')[1], 'base64'));
    writeFileSync(join(shotDir, '..', 'example-record.md'), exports.record);
    console.log(`      saved ${join(shotDir, 'exported-chart.png')} and ${join(shotDir, '..', 'example-record.md')}`);
  }

  // 4. Error case: a spreadsheet file is refused and the current work is kept.
  const xlsx = join(profile, 'lab-results.xlsx');
  writeFileSync(xlsx, Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0]));
  const { root: doc } = await send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await send('DOM.querySelector', { nodeId: doc.nodeId, selector: '#file-input' });
  await send('DOM.setFileInputFiles', { nodeId, files: [xlsx] });
  await sleep(800);
  const err = await evaluate(`document.getElementById('error').hidden ? '' : document.getElementById('error').textContent`);
  check('spreadsheet upload refused with instructions', /spreadsheet file, not CSV/.test(err) && /still loaded/.test(err));
  check('work kept after the error', /run 20: excluded/.test(await text('final')));

  // 5. Import a real file: the Turkish-Excel copy of the clean pendulum data.
  const trFile = join(root, 'site/examples/pendulum-clean-tr-excel.csv');
  const { root: doc2 } = await send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId: n2 } = await send('DOM.querySelector', { nodeId: doc2.nodeId, selector: '#file-input' });
  await send('DOM.setFileInputFiles', { nodeId: n2, files: [trFile] });
  await sleep(1200);
  const banner = await text('banner');
  check('semicolon / decimal-comma CSV imported', /semicolon-separated, decimal comma/.test(banner), banner.slice(0, 70));
  check('imported data analysed (g from pendulum preset)', /g = 9\.801 ± 0\.063/.test(await text('fit-summary')));

  // 6. Phone layout.
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 3, mobile: true });
  await send('Page.navigate', { url });
  await sleep(3000);
  const overflow = await evaluate('document.documentElement.scrollWidth - innerWidth');
  check('no horizontal scrolling at 375 px', overflow <= 0, `overflow ${overflow}px`);
  await screenshot('mobile-first-screen.png');
  await evaluate(`window.scrollTo(0, document.getElementById('compare-card').getBoundingClientRect().top + scrollY - 8)`);
  await sleep(200);
  await screenshot('mobile-compare.png');

  check('no JavaScript errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (e) {
  check('script completed', false, e.message);
} finally {
  ws.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed on ${url} at ${new Date().toISOString()}`);
process.exit(failed ? 1 : 0);
