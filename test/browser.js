// Just enough of the Chrome DevTools Protocol to load the webview in a headless Edge or Chrome, drive it, and
// read back what happened. No packages: Node 22+ has fetch and WebSocket built in.
'use strict';
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const sleep = ms => new Promise(r => setTimeout(r, ms));
// the environment as it was when this file loaded: tests move the home folder later (helpers.fakeHome),
// and a browser started with a made-up USERPROFILE never opens its debugging port
const ENV = Object.assign({}, process.env);
delete ENV.ELECTRON_RUN_AS_NODE;
// Chrome first: it reliably opens its debugging port when headless
const CANDIDATES = [
  process.env.CLAUDE_VIZ_BROWSER,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
];
function findBrowser() { return CANDIDATES.find(p => p && fs.existsSync(p)) || null; }

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map(), listeners = [];
    let id = 0;
    ws.onopen = () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej, method }); ws.send(JSON.stringify({ id: i, method, params })); });
      },
      on(fn) { listeners.push(fn); },
      close() { try { ws.close(); } catch {} },
    });
    ws.onerror = () => reject(new Error('could not connect to ' + url));
    ws.onclose = () => { for (const p of pending.values()) p.rej(new Error(p.method + ': connection closed')); pending.clear(); };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (p) m.error ? p.rej(new Error(p.method + ': ' + m.error.message)) : p.res(m.result);
      } else for (const fn of listeners) fn(m);
    };
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer().once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

// Starts the browser headless with its own throwaway profile. Returns { cdp (the page), close() }.
// Only the process started here is ever stopped; other browser windows are left alone.
async function launch(exe, { width = 360, height = 820 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-viz-browser-'));
  const port = await freePort(), http = `http://127.0.0.1:${port}`;
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-sync', `--remote-debugging-port=${port}`, '--user-data-dir=' + dir, `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore', env: ENV });
  let exited = null;
  proc.on('exit', code => { exited = code; });
  async function stop() {
    if (exited === null) proc.kill();
    for (let i = 0; i < 30 && exited === null; i++) await sleep(100);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  let version = null;
  for (const t0 = Date.now(); !version;) {
    if (exited !== null) { await stop(); throw new Error(`${path.basename(exe)} exited (code ${exited}) before it was ready`); }
    if (Date.now() - t0 > 20000) { await stop(); throw new Error(`${path.basename(exe)} did not open its debugging port within 20s`); }
    await sleep(150);
    try { version = await (await fetch(http + '/json/version')).json(); } catch {}
  }
  const page = (await (await fetch(http + '/json/list')).json()).find(t => t.type === 'page');
  const cdp = await connect(page.webSocketDebuggerUrl);
  return {
    cdp,
    async close() {
      cdp.close();
      try { const b = await connect(version.webSocketDebuggerUrl); await Promise.race([b.send('Browser.close').catch(() => {}), sleep(2000)]); b.close(); } catch {}
      await stop();
    },
  };
}

async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    const ex = r.exceptionDetails.exception;
    throw new Error('in the page: ' + ((ex && (ex.description || ex.value)) || r.exceptionDetails.text));
  }
  return r.result.value;
}

module.exports = { findBrowser, launch, evaluate, sleep };
