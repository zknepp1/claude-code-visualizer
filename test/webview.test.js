// media/panel.js + media/tv-kit.*: the real webview page, built by extension.js with its CSP, loaded in a headless
// Edge or Chrome. Sessions are played into it, and the test checks what ends up on screen: errors, leftovers,
// pieces on top of each other or outside the panel. Skipped if neither browser is installed.
// Screenshots go to CLAUDE_VIZ_SHOTS, or <temp>/claude-viz-test-shots (outside the project: some show real sessions).
'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const url = require('url');
const REAL_PROJECTS = path.join(os.homedir(), '.claude', 'projects');   // read before fakeHome() moves the home folder
const H = require('./helpers');
const B = require('./browser');

const { home, projects } = H.fakeHome();
const mock = H.mockVscode({ cspSource: 'file:', asWebviewUri: uri => url.pathToFileURL(uri.fsPath).href });
const T = require('../src/transcript');
const ext = require('../extension');
const PS = require('../src/personas');

const OUT = process.env.CLAUDE_VIZ_SHOTS || path.join(os.tmpdir(), 'claude-viz-test-shots');
const exe = B.findBrowser();
const LONG = { timeout: 120000 };

// stands in for the VS Code webview API; it runs first, under the page's own nonce
const STUB = `
window.__posted = []; window.__state = null; window.__csp = [];
document.addEventListener('securitypolicyviolation', e => __csp.push(e.violatedDirective + ' blocked ' + (e.blockedURI || 'inline')));
window.acquireVsCodeApi = () => ({ postMessage: m => __posted.push(m), getState: () => __state, setState: s => { __state = s; } });`;

// what's on screen right now (runs in the page)
function snapshot() {
  const $ = id => document.getElementById(id), stage = $('stage'), W = stage.clientWidth;
  const all = sel => [...stage.querySelectorAll(sel)];
  const label = e => e.className.split(' ')[0] + (e.title ? ` "${e.title.slice(0, 40)}"` : e.textContent ? ` "${e.textContent.trim().slice(0, 24)}"` : '');
  // Where a piece sits: its layout box, so a piece that is mid-animation still reports its resting slot. A hexagon
  // is drawn larger or smaller than its box, by its model (the CSS `scale` property), so that is applied here.
  const box = e => {
    let l = e.offsetLeft, t = e.offsetTop, w = e.offsetWidth, h = e.offsetHeight;
    if (e.classList.contains('tv-hex')) { const k = parseFloat(getComputedStyle(e).scale) || 1; l += w * (1 - k) / 2; t += h * (1 - k) / 2; w *= k; h *= k; }
    return { l, t, r: l + w, b: t + h, what: label(e) };
  };
  // pieces at rest (not gliding, not flying home)
  const boxes = all('.tv-worker, .tv-doc, .tv-term, .tv-hex, .ag-label, .hex-name, .hex-stats:not(.none)').filter(e => !e._tvFlying && !e._glide).map(box);
  const overlaps = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) overlaps.push(a.what + ' × ' + b.what);
  }
  const hex = stage.querySelector('.tv-hex:not(.tv-hex--agent)'), chat = stage.querySelector('.chat');
  return {
    mode: $('mode').textContent, title: $('title').textContent, controls: !$('controls').hidden, pos: $('c-pos').textContent,
    cards: all('.tv-worker').length, docs: all('.tv-doc').length, term: all('.tv-term').length, agents: all('.tv-hex--agent').length,
    pill: (stage.querySelector('.tv-pill') || {}).textContent || '',
    status: stage.querySelector('.hex-status').textContent, hex: hex.className,
    chat: [...stage.querySelectorAll('.chat-in .msg')].map(m => m.className.replace(/^msg /, '') + ': ' + m.textContent),
    steps: [...$('timeline').children].map(li => li.querySelector('b').textContent + (li.classList.contains('pending') ? ' …' : li.classList.contains('err') ? ' ✗' : '')),
    pending: $('timeline').querySelectorAll('.tl-item.pending').length,
    outside: boxes.filter(b => b.l < -1 || b.r > W + 1).map(b => b.what),
    overlaps,
    chatOverHex: chat.offsetTop + chat.offsetHeight > hex.offsetTop + 1,
    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    posted: window.__posted.slice(), state: window.__state, csp: window.__csp.slice(),
  };
}

describe('the webview', { skip: !exe && 'no Edge or Chrome found (set CLAUDE_VIZ_BROWSER to one)' }, () => {
  let browser, cdp, pageUrl;
  const problems = [];
  const page = expr => B.evaluate(cdp, expr);
  const snap = () => page(`(${snapshot})()`);
  const click = sel => page(`document.querySelector(${JSON.stringify(sel)}).click()`);
  // post a message the way the extension does, and wait until the panel has handled it
  const post = msg => page(`new Promise(res => { addEventListener('message', function h() { removeEventListener('message', h); setTimeout(res, 0); });
    postMessage(${JSON.stringify(msg)}, '*'); })`);
  const live = events => post({ cmd: 'live', events });
  const shot = async name => { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64')); };
  async function open({ width = 360, height = 820, reduced = false } = {}) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
    await page('window.__old = true').catch(() => {});
    problems.length = 0;
    await cdp.send('Page.navigate', { url: pageUrl });
    await H.waitFor(() => page('!window.__old && document.readyState === "complete" && !!window.__posted && __posted.length > 0').catch(() => false), { what: 'the page to load' });
  }
  function clean(s) {
    assert.deepEqual(problems, [], 'errors in the page');
    assert.deepEqual(s.csp, [], 'blocked by the content security policy');
  }
  function laidOut(s) {
    assert.deepEqual(s.overlaps, [], 'pieces on top of each other');
    assert.deepEqual(s.outside, [], 'pieces outside the panel');
    assert.equal(s.sideways, false, 'the page scrolls sideways');
    assert.equal(s.chatOverHex, false, 'the chat runs into Claude');
  }

  const demoFile = H.writeDemoSession(path.join(projects, 'demo'));
  const SESSION = { id: 'demo-session', title: 'Add a Clear button' };
  const replayEvents = () => T.readSession(demoFile);
  // what a view gets when it opens while the extension is following a session: the watcher's backlog, as read
  const backlog = file => { const out = []; new T.SessionWatch(file, evs => out.push(...evs)).poll(); return out; };

  before(async () => {
    // the page exactly as extension.js builds it, plus the stub
    const ctx = { extensionPath: H.ROOT, subscriptions: [] };
    ext.activate(ctx).hub.voice.ask = async () => '';                   // never the real API
    const host = mock.makeHost('view');
    mock.state.providers['claudeViz.panel'].resolveWebviewView(host);
    for (const s of ctx.subscriptions) s.dispose();
    const html = host.webview.html, nonce = html.match(/'nonce-([^']+)'/)[1];
    const file = path.join(home, 'panel.html');                         // removed with the rest of the fake home
    fs.writeFileSync(file, html.replace(/<script nonce=/, () => `<script nonce="${nonce}">${STUB}</script>\n<script nonce=`));
    pageUrl = url.pathToFileURL(file).href;
    fs.mkdirSync(OUT, { recursive: true });
    browser = await B.launch(exe);
    cdp = browser.cdp;
    cdp.on(m => {
      const p = m.params || {};
      if (m.method === 'Runtime.exceptionThrown') { const d = p.exceptionDetails; problems.push('uncaught: ' + ((d.exception && d.exception.description) || d.text)); }
      else if (m.method === 'Runtime.consoleAPICalled' && /^(error|warning|assert)$/.test(p.type))
        problems.push('console.' + p.type + ': ' + p.args.map(a => (a.value !== undefined ? a.value : a.description || '')).join(' '));
      else if (m.method === 'Log.entryAdded' && p.entry.level === 'error') problems.push('browser: ' + p.entry.text + (p.entry.url ? ' (' + p.entry.url + ')' : ''));
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');
  });
  after(async () => {
    if (browser) await browser.close();
    console.log('\nScreenshots: ' + OUT);
  });

  test('loads without errors, says it is ready, and explains itself when there is no session', async () => {
    await open();
    let s = await snap();
    assert.deepEqual(s.posted, [{ cmd: 'ready' }]);
    assert.equal(s.title, 'Waiting for a Claude Code session…');
    await post({ cmd: 'reset', mode: 'live', session: null, events: [], pinned: false });
    s = await snap();
    assert.match(s.chat.join('\n'), /Start a Claude Code chat/);
    clean(s); laidOut(s);
    await shot('01-no-session');
  });

  test('a finished session, opened live: the turn is done and everything is back inside Claude', async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: backlog(demoFile), pinned: false });
    const s = await snap();
    assert.equal(s.title, 'Add a Clear button');
    assert.equal(s.controls, false);
    assert.deepEqual([s.cards, s.docs, s.term, s.agents], [0, 0, 0, 0], 'cards, sheets, terminal, sub-agents left out');
    assert.equal(s.pill, 'done · 15s');
    assert.match(s.hex, /\bwaiting\b/);
    assert.equal(s.pending, 0);
    assert.equal(s.steps.at(-1), 'Done');
    assert.ok(s.steps.includes('Terminal ✗'), 'the failing command is not marked');
    assert.ok(s.chat.some(c => /^user: Add a Clear button/.test(c)), 'your prompt is missing from the chat');
    assert.ok(s.chat.some(c => /^reply: I added a Clear button/.test(c)), "Claude's reply is missing from the chat");
    clean(s); laidOut(s);
    await shot('02-finished-session');
  });

  test("the timeline shows Claude's reply as text, without markdown symbols (like the chat bubble does)", async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: backlog(demoFile) });
    const details = await page(`[...document.querySelectorAll('#timeline .tl-item .d')].map(d => d.textContent)`);
    const reply = details.find(d => d.includes('button to the header'));
    assert.ok(reply, 'the reply is not in the timeline');
    assert.doesNotMatch(reply, /\*\*/);
  });

  test('in a wide panel, a lone card or sheet sits under Claude, not off to one side', async () => {
    await open({ width: 900, height: 700 });
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [
      { type: 'prompt', agent: 'main', ts: H.T0, text: 'Look' },
      { type: 'tool', agent: 'main', ts: H.T0 + 10, id: 'r1', name: 'Read', kind: 'doc', target: 'notes.md', detail: '{}' },
      { type: 'tool', agent: 'main', ts: H.T0 + 20, id: 'g1', name: 'Grep', kind: '', target: '“x”', detail: '{}' },
      { type: 'tool', agent: 'main', ts: H.T0 + 30, id: 'a1', name: 'Agent', kind: '', target: 'Helper', detail: '{}' },
    ] });
    const s = await snap();
    const off = await page(`(() => { const s = document.getElementById('stage'), mid = e => e.offsetLeft + e.offsetWidth / 2, hex = mid(s.querySelector('.tv-hex:not(.tv-hex--agent)'));
      return { sheet: Math.round(mid(s.querySelector('.tv-doc')) - hex), card: Math.round(mid(s.querySelector('.tv-worker')) - hex), agent: Math.round(mid(s.querySelector('.tv-hex--agent')) - hex) }; })()`);
    await shot('13-wide-panel-one-of-each');
    assert.ok(Math.abs(off.sheet) <= 60, `the sheet is ${off.sheet}px from Claude's center line`);
    assert.ok(Math.abs(off.card) <= 60, `the card is ${off.card}px from Claude's center line`);
    assert.ok(Math.abs(off.agent) <= 60, `the sub-agent is ${off.agent}px from Claude's center line`);
    laidOut(s);
  });

  // ---------- the model shows in the hexagon ----------
  // what the hexagons look like right now, measured as drawn (the model's size is a CSS scale, so not offsetWidth)
  const look = () => page(`(() => {
    const s = document.getElementById('stage'), r = e => e.getBoundingClientRect(), main = s.querySelector('.tv-hex:not(.tv-hex--agent)');
    const body = e => r(e.querySelector('.tv-hex-body'));
    // the aura: whether it shows, how wide it is drawn, how bright it is at rest (it breathes around that), how long
    // one breath takes, and whether its color drifts
    const aura = e => { const a = e.querySelector('.tv-hex-aura'), cs = getComputedStyle(a), hs = getComputedStyle(e), on = +cs.opacity > 0.02;
      return { on, width: on ? Math.round(a.offsetWidth * (parseFloat(hs.scale) || 1)) : 0, glow: on ? +hs.getPropertyValue('--tv-aura-o') : 0,
        breath: on ? parseFloat(cs.animationDuration) : 0, drifts: cs.animationName.includes('tvAuraShift') }; };
    const name = s.querySelector('.hex-name'), chat = s.querySelector('.chat'), ag = s.querySelector('.tv-hex--agent');
    return { name: name.textContent, tier: +main.dataset.tier || 0, width: Math.round(body(main).width), aura: aura(main),
      old: s.querySelectorAll('.tv-hex-ring, .tv-hex-spark, .tv-hex-orbit').length,
      gapBelow: Math.round(r(name).top - body(main).bottom), gapAbove: Math.round(body(main).top - r(chat).bottom),
      agent: ag && { aura: aura(ag), model: s.querySelector('.ag-model').textContent, width: Math.round(body(ag).width),
        gapBelow: Math.round(r(s.querySelector('.ag-label')).top - body(ag).bottom), gapAbove: Math.round(body(ag).top - r(name).bottom) } };
  })()`);
  const MODELS = [
    { model: 'claude-haiku-5-5', name: 'Haiku 5.5', family: 'haiku', tier: 1 },
    { model: 'claude-sonnet-5-5', name: 'Sonnet 5.5', family: 'sonnet', tier: 2 },
    { model: 'claude-opus-5-5', name: 'Opus 5.5', family: 'opus', tier: 3 },
    { model: 'claude-fable-5-2', name: 'Fable 5.2', family: 'fable', tier: 4 },
  ];
  const modelEv = (m, ts, agent = 'main') => Object.assign({ type: 'model', agent, ts }, m);

  test('a bigger model is a bigger hexagon with a wider, brighter aura, named under it; sub-agents get the aura and a name at their own size', async () => {
    const seen = [];
    for (const m of MODELS) {
      await open({ width: 300, height: 800 });
      await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [
        { type: 'prompt', agent: 'main', ts: H.T0, text: 'Which model are you?' },
        modelEv(m, H.T0 + 10),
        { type: 'thinking', agent: 'main', ts: H.T0 + 20, mid: 'm1', text: 'Thinking it over.', durMs: 900 },
        { type: 'tool', agent: 'main', ts: H.T0 + 30, id: 'a1', name: 'Agent', kind: '', target: 'Helper', detail: '{}' },
        modelEv(m, H.T0 + 40, 'a1'),
        { type: 'tool', agent: 'main', ts: H.T0 + 50, id: 'b1', name: 'Bash', kind: 'terminal', target: 'Run the tests', detail: 'Run the tests' },
      ] });
      const v = await look(), s = await snap();
      await shot(`14-model-${m.tier}-${m.family}`);
      assert.equal(v.name, m.name);
      assert.deepEqual([v.tier, v.aura.on, v.old], [m.tier, true, 0], m.name + ': its aura shows, and there are no rings or orbiting dots');
      assert.ok(v.gapBelow >= 2 && v.gapBelow <= 14, `${m.name}: its name is ${v.gapBelow}px below the hexagon`);
      assert.ok(v.gapAbove >= 0, `${m.name}: the chat is ${-v.gapAbove}px into the hexagon`);
      assert.deepEqual([v.agent.aura.on, v.agent.aura.glow, v.agent.model], [true, v.aura.glow, m.name], m.name + ' sub-agent: aura, model line');
      assert.ok(v.agent.gapBelow >= 0 && v.agent.gapAbove >= 0, `${m.name} sub-agent: it runs into a label (${v.agent.gapAbove}px above, ${v.agent.gapBelow}px below)`);
      laidOut(s); clean(s);
      seen.push(v);
    }
    const widths = seen.map(v => v.width);
    assert.deepEqual(widths, [...new Set(widths)].sort((a, b) => a - b), 'each bigger model is drawn bigger: ' + widths.join(' < '));
    // the aura: wider and brighter with each model, breathing a little faster; only the largest drifts between colors
    for (const [k, up] of [['width', true], ['glow', true], ['breath', false]]) {
      const a = seen.map(v => v.aura[k]);
      assert.deepEqual(a, [...new Set(a)].sort((x, y) => up ? x - y : y - x), `the aura's ${k} should ${up ? 'grow' : 'shrink'} with each model: ` + a.join(' '));
    }
    assert.deepEqual(seen.map(v => v.aura.drifts), [false, false, false, true]);
    assert.equal(new Set(seen.map(v => v.agent.width)).size, 1, 'sub-agents stay the same size');
  });

  test('before a model is known (and for one we do not know), it is the plain hexagon called Claude', async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [{ type: 'prompt', agent: 'main', ts: H.T0, text: 'Hi' }] });
    const plain = await look();
    assert.deepEqual([plain.name, plain.aura.on, plain.old], ['Claude', false, 0]);
    await live([modelEv({ model: 'some-other-model', name: 'some-other-model', family: '', tier: 0 }, H.T0 + 10)]);
    await H.sleep(800);
    const other = await look();
    assert.deepEqual([other.name, other.aura.on, other.width], ['some-other-model', false, plain.width]);
    clean(await snap());
  });

  test('switching model mid-session: the hexagon grows or shrinks into it, and the timeline says so', LONG, async () => {
    await open();
    const [haiku, , opus, fable] = MODELS;
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [
      { type: 'prompt', agent: 'main', ts: H.T0, text: 'First' }, modelEv(opus, H.T0),
      { type: 'text', agent: 'main', ts: H.T0 + 1000, mid: 'm1', text: 'Done.' }, { type: 'turnEnd', agent: 'main', ts: H.T0 + 1000, mid: 'm1' },
    ] });
    const a = await look();
    assert.equal((await snap()).steps.filter(x => x === 'Model').length, 0, 'the first model is not a switch');
    await live([{ type: 'prompt', agent: 'main', ts: H.T0 + 5000, text: 'Now think harder' }, modelEv(fable, H.T0 + 5000)]);
    await H.sleep(300);
    await shot('15-model-switch-growing');
    await H.sleep(700);
    const b = await look();
    await shot('15-model-switched-up');
    assert.deepEqual([b.name, b.aura.drifts], ['Fable 5.2', true]);
    assert.ok(b.aura.width > a.aura.width && b.aura.glow > a.aura.glow, `Fable's aura (${b.aura.width}px) is not wider and brighter than Opus's (${a.aura.width}px)`);
    assert.ok(b.width > a.width, `Fable (${b.width}px) is not bigger than Opus (${a.width}px)`);
    // the same model again (its reply, or another id for it) is not a switch
    await live([modelEv(Object.assign({}, fable, { model: 'claude-fable-5-2-20260101' }), H.T0 + 6000)]);
    await live([{ type: 'prompt', agent: 'main', ts: H.T0 + 9000, text: 'Quick one' }, modelEv(haiku, H.T0 + 9000)]);
    await H.sleep(1000);
    const c = await look(), s = await snap();
    await shot('15-model-switched-down');
    assert.deepEqual([c.name, c.aura.drifts], ['Haiku 5.5', false]);
    assert.ok(c.aura.on && c.aura.width < a.aura.width, `Haiku's aura (${c.aura.width}px) is not smaller than Opus's (${a.aura.width}px)`);
    assert.ok(c.width < a.width, `Haiku (${c.width}px) is not smaller than Opus (${a.width}px)`);
    assert.deepEqual(await page(`[...document.querySelectorAll('#timeline .tl-item')].filter(li => li.querySelector('b').textContent === 'Model').map(li => li.querySelector('.d').textContent.trim())`),
      ['Switched to Fable 5.2 (from Opus 5.5)', 'Switched to Haiku 5.5 (from Fable 5.2)']);
    laidOut(s); clean(s);
  });

  test('a replay shows the model switch where it happened, and seeking back undoes it', LONG, async () => {
    await open();
    const [, , opus, fable] = MODELS;
    const evs = [
      { type: 'prompt', agent: 'main', ts: H.T0, text: 'First' }, modelEv(opus, H.T0),
      { type: 'text', agent: 'main', ts: H.T0 + 1000, mid: 'm1', text: 'Done.' }, { type: 'turnEnd', agent: 'main', ts: H.T0 + 1000, mid: 'm1' },
      { type: 'prompt', agent: 'main', ts: H.T0 + 5000, text: 'Second' }, modelEv(fable, H.T0 + 5000),
      { type: 'text', agent: 'main', ts: H.T0 + 6000, mid: 'm2', text: 'Done again.' }, { type: 'turnEnd', agent: 'main', ts: H.T0 + 6000, mid: 'm2' },
    ];
    await post({ cmd: 'reset', mode: 'replay', session: SESSION, events: evs });
    await click('#c-play');
    const seek = i => page(`(() => { const r = document.getElementById('c-seek'); r.value = ${i}; r.dispatchEvent(new Event('input')); })()`);
    await seek(evs.length);
    assert.equal((await look()).name, 'Fable 5.2');
    await seek(4);
    const back = await look();
    assert.deepEqual([back.name, back.tier, back.aura.drifts], ['Opus 5.5', 3, false]);
    await seek(1);
    assert.equal((await look()).name, 'Claude');
    clean(await snap());
  });

  // ---------- effort: Claude's pulse while it thinks, and the level beside its name ----------
  const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
  const effortEv = (level, ts, extra) => Object.assign({ type: 'effort', agent: 'main', ts, level, rank: EFFORTS.indexOf(level) + 1 }, extra || {});
  // the pulse as drawn right now: whether a wave is going out, how often (ms), how far it reaches (times the
  // hexagon's size), how bright it starts and how bold its line is
  const pulse = () => page(`(() => {
    const s = document.getElementById('stage'), hex = s.querySelector('.tv-hex:not(.tv-hex--agent)'), p = hex.querySelector('.tv-hex-pulse'), cs = getComputedStyle(p), hs = getComputedStyle(hex);
    const num = (k, d) => { const v = parseFloat(hs.getPropertyValue(k)); return isNaN(v) ? d : v; };
    return { on: cs.animationName === 'tvPulse', every: Math.round(parseFloat(cs.animationDuration) * 1000), reach: num('--tv-pulse-s', 1.45), bright: num('--tv-pulse-o', .7),
      bold: parseFloat(cs.strokeWidth), white: cs.stroke === 'rgb(245, 241, 255)', waves: hex.querySelectorAll('.tv-hex-pulse').length,
      effort: +hex.dataset.effort || 0, boost: hex.classList.contains('boost'), name: s.querySelector('.hex-name').textContent,
      old: s.querySelectorAll('.tv-hex-ring, .tv-hex-spark, .tv-hex-orbit').length };
  })()`);

  test('effort: while Claude thinks, its pulse comes quicker, bolder, brighter and further with each level; the level beside its name', LONG, async () => {
    for (const [m, w] of [[MODELS[3], 300], [MODELS[0], 300], [MODELS[2], 900]]) {
      const seen = [];
      for (const level of EFFORTS) {
        await open({ width: w, height: 800 });
        await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [
          { type: 'prompt', agent: 'main', ts: H.T0, text: 'Think about it' }, modelEv(m, H.T0), effortEv(level, H.T0 + 10),
          { type: 'thinking', agent: 'main', ts: H.T0 + 20, mid: 'm1', text: 'Working through the cases one at a time.', durMs: 2000, tokens: 900 },
        ] });
        await H.sleep(500);
        const o = await pulse(), s = await snap(), what = `${m.name} at ${level}, ${w}px`;
        if (w === 300 && (m.tier === 4 || level === 'high')) await shot(`17-effort-${m.family}-${level}`);
        // one wave at a time, never a set of rings; and nothing circling the hexagon
        assert.deepEqual([o.on, o.effort, o.waves, o.old, o.white], [true, EFFORTS.indexOf(level) + 1, 1, 0, false], what + ': pulse');
        assert.equal(o.name, `${m.name} · ${level}`);
        laidOut(s); clean(s);
        seen.push(o);
      }
      for (const [k, up] of [['every', false], ['reach', true], ['bright', true], ['bold', true]]) {
        const v = seen.map(o => o[k]);
        assert.deepEqual(v, [...new Set(v)].sort((a, b) => up ? a - b : b - a), `${m.name}, ${w}px: the pulse's "${k}" should ${up ? 'grow' : 'shrink'} with each level: ` + v.join(' '));
      }
    }
    // once it stops thinking, the pulse is the ordinary one again
    await live([{ type: 'text', agent: 'main', ts: H.T0 + 3000, mid: 'm1', text: 'Here is the answer.' }]);
    await H.sleep(600);
    const after = await pulse();
    assert.deepEqual([after.on, after.every, after.reach, after.bold], [true, 1600, 1.45, 1.5], 'the effort pulse stays while Claude is writing');
  });

  test('changing effort mid-session shows in the timeline; a one-turn boost pulses white and says so; sub-agents name their level', async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [
      { type: 'prompt', agent: 'main', ts: H.T0, text: 'First' }, modelEv(MODELS[2], H.T0), effortEv('high', H.T0),
      { type: 'text', agent: 'main', ts: H.T0 + 1000, mid: 'm1', text: 'Done.' }, { type: 'turnEnd', agent: 'main', ts: H.T0 + 1000, mid: 'm1' },
    ] });
    assert.equal((await snap()).steps.filter(x => x === 'Effort').length, 0, 'the first level is not a change');
    await live([{ type: 'prompt', agent: 'main', ts: H.T0 + 5000, text: 'Harder' }, effortEv('xhigh', H.T0 + 5000)]);
    await live([{ type: 'prompt', agent: 'main', ts: H.T0 + 9000, text: 'ultrathink' }, effortEv('max', H.T0 + 9000, { base: 'xhigh' }),
      { type: 'thinking', agent: 'main', ts: H.T0 + 9100, mid: 'm3', text: 'Going deep.', durMs: 4000, tokens: 5200 }]);
    await H.sleep(500);
    const boosted = await pulse();
    await shot('18-effort-boosted-turn');
    assert.deepEqual([boosted.effort, boosted.boost, boosted.white, boosted.name], [5, true, true, 'Opus 5.5 · max (this turn)']);
    await live([{ type: 'prompt', agent: 'main', ts: H.T0 + 20000, text: 'Normal again' }, effortEv('xhigh', H.T0 + 20000)]);
    const back = await pulse();
    assert.deepEqual([back.effort, back.boost, back.name], [4, false, 'Opus 5.5 · xhigh']);
    assert.deepEqual(await page(`[...document.querySelectorAll('#timeline .tl-item')].filter(li => li.querySelector('b').textContent === 'Effort').map(li => li.querySelector('.d').textContent.trim())`),
      ['high → xhigh', 'max for this turn (setting: xhigh)', 'back to xhigh']);
    // a sub-agent's model line names its level
    await live([{ type: 'tool', agent: 'main', ts: H.T0 + 21000, id: 'a1', name: 'Agent', kind: '', target: 'Helper', detail: '{}' },
      modelEv(MODELS[0], H.T0 + 21100, 'a1'), effortEv('medium', H.T0 + 21100, { agent: 'a1' })]);
    assert.equal(await page(`document.querySelector('.ag-model').textContent`), 'Haiku 5.5 · medium');
    clean(await snap());
  });

  test("each thought in the timeline says how long it took and how much it really thought", async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: backlog(demoFile) });
    // the session ended long ago: Claude is waiting for you, and sends out no pulse
    assert.equal((await pulse()).on, false, 'a pulse still going out on a finished session');
    const thoughts = await page(`[...document.querySelectorAll('#timeline .tl-item')].filter(li => li.querySelector('b').textContent === 'Thought').map(li => li.querySelector('.dur').textContent)`);
    assert.deepEqual(thoughts, ['1.2s · 640 tokens', '2.5s · 1.4k tokens']);
    await shot('19-thought-tokens');
    clean(await snap());
  });

  test('Clear asks the extension to clear; the cleared scene keeps the model, and new activity shows up in it', async () => {
    await open({ width: 300, height: 800 });
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: backlog(demoFile) });
    assert.ok((await snap()).steps.length > 5);
    await click('#b-clear');
    assert.deepEqual((await snap()).posted.at(-1), { cmd: 'clear' });
    // what the extension answers with: the same live session, with only its model left
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [modelEv(MODELS[2], H.T0)] });
    let s = await snap();
    const v = await look();
    await shot('16-cleared');
    assert.deepEqual([s.steps.length, s.chat.length, s.cards, s.docs, s.term, s.agents, s.pill], [0, 0, 0, 0, 0, 0, '']);
    assert.deepEqual([s.mode, s.title, v.name, v.tier], ['live', 'Add a Clear button', 'Opus 5.5', 3]);
    const titleWidth = await page(`Math.round(document.getElementById('title').getBoundingClientRect().width)`);
    assert.ok(titleWidth >= 60, `the header buttons leave the session title only ${titleWidth}px in a 300px panel`);
    await live([{ type: 'prompt', agent: 'main', ts: H.T0 + 60000, text: 'Fresh start' }]);
    s = await snap();
    assert.deepEqual(s.steps, ['You']);
    laidOut(s); clean(s);
    // from a replay, Clear also leaves the replay
    await post({ cmd: 'reset', mode: 'replay', session: SESSION, events: replayEvents() });
    await click('#b-clear');
    await H.sleep(900);
    assert.equal((await snap()).pos, '1 / ' + replayEvents().length, 'the replay kept playing after Clear');
  });

  test('a turn cut short by an API error ends in red, not as "done"', async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [
      { type: 'prompt', agent: 'main', ts: H.T0, text: 'Hi' },
      { type: 'text', agent: 'main', ts: H.T0 + 2000, mid: 'e1', text: 'API Error: 529 Overloaded' },
      { type: 'turnEnd', agent: 'main', ts: H.T0 + 2000, mid: 'e1', failed: true },
    ] });
    const s = await snap();
    assert.equal(s.pill, 'stopped by an error · 2.0s');
    assert.equal(s.steps.at(-1), 'Stopped by an error');
    assert.equal(await page(`document.querySelector('.tv-pill').classList.contains('bad')`), true);
    assert.match(s.hex, /\bwaiting\b/);
    clean(s);
  });

  test('a panel opened after a session ran lists the same steps as a replay of it', async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: backlog(demoFile) });
    const opened = (await snap()).steps;
    await post({ cmd: 'reset', mode: 'replay', session: SESSION, events: replayEvents() });
    await click('#c-play');                                              // pause, then jump to the end
    await page(`(() => { const r = document.getElementById('c-seek'); r.value = r.max; r.dispatchEvent(new Event('input')); })()`);
    const replayed = (await snap()).steps;
    assert.deepEqual(opened, replayed);
  });

  test('streams a session live, with its animations, then puts everything away', LONG, async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [] });
    const evs = replayEvents();
    let at = 0;
    const through = async pred => {
      const i = evs.findIndex((e, k) => k >= at && pred(e));
      assert.ok(i >= 0, 'no such event');
      for (; at <= i; at++) { await live([evs[at]]); await H.sleep(80); }
    };
    const call = id => e => e.type === 'tool' && e.id === id, answer = id => e => e.type === 'result' && e.id === id;

    await through(e => e.type === 'thinking');
    await H.sleep(700);
    let s = await snap();
    assert.ok(s.chat.some(c => c.startsWith('thought: ')), 'no thought bubble');
    await shot('03-live-thinking');

    await through(call('t1'));
    await H.sleep(1100);
    s = await snap();
    assert.equal(s.term, 1, 'no terminal');
    assert.equal(s.status, 'List the project files');
    laidOut(s);
    await shot('04-live-terminal');
    await through(answer('t1'));

    await through(call('t2'));
    await H.sleep(700);
    s = await snap();
    assert.equal(s.docs, 1, 'no document sheet');
    assert.equal(s.status, 'reading extension.js');
    laidOut(s);
    await shot('05-live-reading');
    await through(answer('t2'));

    await through(call('t4'));
    await H.sleep(900);
    s = await snap();
    assert.equal(s.cards, 2, 'not one card per search');
    laidOut(s);
    await shot('06-live-tool-cards');
    await through(answer('t4'));

    await through(call('st1'));
    await H.sleep(900);
    s = await snap();
    assert.equal(s.agents, 1, 'no sub-agent');
    laidOut(s);
    await shot('07-live-sub-agent');
    await through(answer('t5'));

    await through(answer('t7'));
    await H.sleep(700);
    await shot('08-live-failed-command');

    await through(e => e.type === 'turnEnd');
    await H.sleep(4500);
    s = await snap();
    assert.deepEqual([s.cards, s.docs, s.term, s.agents], [0, 0, 0, 0], 'cards, sheets, terminal, sub-agents left out');
    assert.equal(s.pill, 'done · 15s');
    assert.equal(s.pending, 0);
    clean(s); laidOut(s);
    await shot('09-live-done');
  });

  // 12 searches, 6 reads and a command at once: more than the 8 cards and 4 sheets there is room for
  function rush() {
    let n = 0;
    const ev = o => Object.assign({ agent: 'main', ts: H.T0 + (n++) * 20 }, o);
    const calls = [ev({ type: 'prompt', text: 'Look through everything' })];
    for (let i = 0; i < 12; i++) calls.push(ev({ type: 'tool', id: 'g' + i, name: 'Grep', kind: '', target: `“needle${i}” in .js files`, detail: '{}' }));
    for (let i = 0; i < 6; i++) calls.push(ev({ type: 'tool', id: 'r' + i, name: 'Read', kind: i % 2 ? 'code' : 'doc', target: `file${i}.${i % 2 ? 'js' : 'md'}`, detail: '{}' }));
    calls.push(ev({ type: 'tool', id: 'b0', name: 'Bash', kind: 'terminal', target: 'Run the tests', detail: 'Run the tests' }));
    const results = calls.filter(e => e.type === 'tool').map(e => ev({ type: 'result', id: e.id, name: e.name, ok: true, preview: e.name === 'Read' ? '40 lines' : 'done', detail: 'ok' }));
    return { calls, results, end: ev({ type: 'turnEnd' }) };
  }
  for (const [w, h] of [[300, 800], [900, 700]]) test(`many calls at once, ${w}px wide: each gets its own slot, and all of them come home`, LONG, async () => {
    await open({ width: w, height: h });
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [] });
    const { calls, results, end } = rush();
    await live(calls);
    await H.sleep(1600);
    let s = await snap();
    assert.deepEqual([s.cards, s.docs, s.term], [8, 4, 1], 'cards, sheets, terminal');
    laidOut(s);
    await shot(`10-many-calls-${w}px`);
    await live(results);
    await H.sleep(800);
    await live([end]);
    await H.sleep(4500);
    s = await snap();
    assert.deepEqual([s.cards, s.docs, s.term], [0, 0, 0], 'left out');
    assert.equal(s.pending, 0);
    clean(s);
  });

  test('an interrupt cancels whatever was running', async () => {
    await open();
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [
      { type: 'prompt', agent: 'main', ts: H.T0, text: 'Run everything' },
      { type: 'tool', agent: 'main', ts: H.T0 + 1000, id: 'b1', name: 'Bash', kind: 'terminal', target: 'Run the tests', detail: 'Run the tests' },
      { type: 'tool', agent: 'main', ts: H.T0 + 1000, id: 'g1', name: 'Grep', kind: '', target: '“x”', detail: '{}' },
      { type: 'interrupt', agent: 'main', ts: H.T0 + 3000 },
    ] });
    const s = await snap();
    assert.deepEqual([s.cards, s.term], [0, 0]);
    assert.equal(s.pill, 'interrupted · 3.0s');
    assert.equal(s.steps.at(-1), 'Interrupted');
    assert.doesNotMatch(s.hex, /\bactive\b/);
    clean(s);
  });

  test('replay: controls, speed, playing to the end, and starting over from a timeline step', LONG, async () => {
    await open();
    const evs = replayEvents(), end = `${evs.length} / ${evs.length}`;
    await post({ cmd: 'reset', mode: 'replay', session: SESSION, events: evs });
    let s = await snap();
    assert.equal(s.mode, 'replay');
    assert.equal(s.controls, true);
    await page(`(() => { const s = document.getElementById('c-speed'); s.value = '10'; s.dispatchEvent(new Event('change')); })()`);
    await H.waitFor(async () => (await snap()).pos === end, { timeout: 30000, what: 'the replay to finish' });
    await H.sleep(3500);
    s = await snap();
    assert.deepEqual([s.cards, s.docs, s.term, s.agents], [0, 0, 0, 0], 'cards, sheets, terminal, sub-agents left out');
    assert.equal(s.pill, 'done · 15s');
    assert.equal(s.state.speed, 10, 'speed not remembered');
    assert.equal(await page(`document.getElementById('c-play').textContent`), '▶');
    laidOut(s);
    await shot('11-replay-finished');
    // ⤺ on the 4th step: the scene is rebuilt up to just before it
    const i = await page(`(() => { const li = document.querySelectorAll('#timeline .tl-item')[3]; li.querySelector('.seek').click(); return +li.dataset.i; })()`);
    s = await snap();
    assert.equal(s.pos, `${i} / ${evs.length}`);
    assert.equal(s.steps.length, 3);
    await click('#c-play');
    await H.waitFor(async () => (await snap()).pos === end, { timeout: 30000, what: 'the replay to finish again' });
    await click('#c-live'); await click('#b-replay'); await click('#b-pick');
    s = await snap();
    assert.deepEqual(s.posted.slice(-3), [{ cmd: 'live' }, { cmd: 'replayCurrent' }, { cmd: 'pick' }]);
    clean(s);
  });

  test('the timeline toggle and the sub-agent filter work and are saved', async () => {
    await open();
    await post({ cmd: 'reset', mode: 'replay', session: SESSION, events: replayEvents() });
    await click('#c-play');
    await click('#t-toggle');
    await H.sleep(700);
    let s = await snap();
    assert.equal(await page(`document.body.classList.contains('tl-collapsed')`), true);
    assert.equal(s.state.tlOpen, false);
    laidOut(s);
    await shot('12-timeline-collapsed');
    await click('#t-toggle');
    await click('#t-sub');
    assert.equal(await page(`document.getElementById('timeline').classList.contains('hide-sub')`), true);
    s = await snap();
    assert.equal(s.state.tlOpen, true);
    assert.equal(s.state.showSub, false);
    clean(s);
  });

  test('with reduced motion, a live session ends up in the same place without animating', async () => {
    await open({ reduced: true });
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [] });
    await live(replayEvents());
    const s = await snap();
    assert.deepEqual([s.cards, s.docs, s.term, s.agents], [0, 0, 0, 0]);
    assert.equal(s.pill, 'done · 15s');
    clean(s); laidOut(s);
  });

  // ---------- personality: the look, the stats, and what it says ----------
  const persona = () => page(`(() => {
    const $ = id => document.getElementById(id), hex = document.querySelector('.tv-hex:not(.tv-hex--agent)'), cs = getComputedStyle(document.body);
    return { look: document.body.dataset.look, name: $('p-name').textContent, tag: $('p-tag').textContent,
      chips: [...$('p-pick').children].map(b => b.textContent + (b.getAttribute('aria-checked') === 'true' ? ' ✓' : '')),
      stats: Object.fromEntries([...document.querySelectorAll('.hex-stats .hs')].map(r => [r.dataset.key, +r.querySelector('.v').textContent])),
      bars: [...document.querySelectorAll('.hex-stats .meter i')].map(i => i.style.width),
      names: [...document.querySelectorAll('.hex-stats .k')].map(k => [...k.children].filter(x => getComputedStyle(x).display !== 'none').map(x => x.textContent).join('|')),
      sheet: (() => { const b = document.querySelector('.hex-stats'), h = hex.getBoundingClientRect(), r = b.getBoundingClientRect(), rows = [...b.children].map(x => x.getBoundingClientRect());
        return { shown: getComputedStyle(b).display !== 'none', width: Math.round(r.width), leftOfHex: Math.round(h.left - r.right), level: Math.abs((r.top + r.bottom) / 2 - (h.top + h.bottom) / 2) <= 4 && r.height <= 52,
          rowsFit: rows.every(x => x.top >= r.top - .5 && x.bottom <= r.bottom + .5), barWidth: Math.round(b.querySelector('.meter').getBoundingClientRect().width), barHeight: Math.round(b.querySelector('.meter').getBoundingClientRect().height),
          fill: Math.round(100 * b.querySelector('.meter i').getBoundingClientRect().width / b.querySelector('.meter').getBoundingClientRect().width),
          tip: b.children[0].title }; })(),
      accent: cs.getPropertyValue('--tv-thinking').trim(), bg: cs.backgroundColor, backdrop: getComputedStyle($('stage')).backgroundImage !== 'none',
      hexStroke: getComputedStyle(hex.querySelector('.tv-hex-body')).stroke, hexFill: getComputedStyle(hex.querySelector('.tv-hex-body')).fill,
      faces: [...hex.querySelectorAll('.tv-acc')].filter(g => getComputedStyle(g).display !== 'none').map(g => g.getAttribute('class').replace('tv-acc tv-acc-', '')),
      pickedInSight: (() => { const k = $('p-pick'), b = k.querySelector('[aria-checked="true"]'), kr = k.getBoundingClientRect(), br = b.getBoundingClientRect(); return br.top >= kr.top - 1 && br.bottom <= kr.bottom + 1; })(),
      nameFits: $('p-name').getBoundingClientRect().right <= $('p-toggle').getBoundingClientRect().right && $('p-toggle').scrollWidth <= $('p-toggle').clientWidth,
      open: !document.body.classList.contains('p-collapsed'), cardHeight: $('p-card').offsetHeight, stageHeight: $('stage').clientHeight,
      inside: $('persona').getBoundingClientRect().right <= document.documentElement.clientWidth + 1 && [...$('p-card').querySelectorAll('*')].every(e => e.getBoundingClientRect().right <= document.documentElement.clientWidth + 1),
      voice: $('p-voice').textContent, mute: $('p-mute').textContent, key: !$('p-key').hidden };
  })()`);
  const sayEv = (p, text, ts, why = 'working') => ({ type: 'say', agent: 'main', ts, text, why, persona: p.id, who: p.label, glyph: p.glyph });

  test('opens as the personality it was given: its name, the others to pick from, and its five stats on screen', async () => {
    await open({ width: 300, height: 800 });
    const p = await persona(), s = await snap();
    assert.deepEqual([p.look, p.name, p.tag, p.open], ['sage', 'Wise old wizard', 'Weighs every line like a spell', true]);
    assert.deepEqual(p.chips.slice(0, 5), ['◈ Wise old wizard ✓', '★ Over-caffeinated cheerleader', "◑ Grumpy old man who doesn't buy it", '✸ Sassy 16-year-old', '◯ Laid-back yoga teacher']);
    assert.deepEqual(p.chips, PS.PERSONAS.map((x, i) => x.glyph + ' ' + x.label + (i ? '' : ' ✓')));
    assert.deepEqual(p.stats, PS.persona('sage').stats);
    assert.deepEqual(p.bars, ['70%', '90%', '10%', '95%', '15%']);
    // the stats are a sheet beside the hexagon: level with it, to its left, short names in a narrow panel
    assert.deepEqual(p.names, ['DBG', 'PAT', 'CHA', 'WIS', 'SNK']);
    assert.ok(p.sheet.shown && p.sheet.level && p.sheet.rowsFit, 'the stats are not level with the hexagon: ' + JSON.stringify(p.sheet));
    assert.ok(p.sheet.leftOfHex >= 6 && p.sheet.leftOfHex <= 40, `the stats are ${p.sheet.leftOfHex}px from the hexagon`);
    assert.ok(p.sheet.barWidth >= 24, `the stat bars are only ${p.sheet.barWidth}px wide`);
    assert.deepEqual([p.sheet.barHeight, p.sheet.fill], [4, 70], 'the Debugging bar is not a thin track filled to 70%');
    assert.match(p.sheet.tip, /^Debugging: How hard it pounces on errors/);
    assert.deepEqual(p.faces, ['sage'], 'the hexagon wears the wrong face');
    assert.match(p.voice, /^Reports about every 15s while Claude works$/);
    assert.deepEqual([p.mute, p.key], ['Mute', false]);
    assert.ok(p.inside, 'the personality card runs off the side of a 300px panel');
    // thirteen to pick from, and their names are whole phrases: three rows of chips show at a time and the rest scroll
    assert.ok(p.cardHeight <= 110, `the card is ${p.cardHeight}px tall: only three rows of choices should show at 300px`);
    assert.ok(p.pickedInSight && p.nameFits, 'the picked one is scrolled out of sight, or its name runs out of the bar');
    assert.ok(p.stageHeight >= 330, `the card leaves the stage only ${p.stageHeight}px`);
    assert.deepEqual(s.posted, [{ cmd: 'ready' }], 'drawing the personality should not post anything');
    clean(s); laidOut(s);
  });

  test('picking another personality changes the colors, the backdrop, the face and the stats, and tells the extension', LONG, async () => {
    await open({ width: 300, height: 800 });
    const [sage, ...others] = PS.PERSONAS;
    const scene = [
      { type: 'prompt', agent: 'main', ts: H.T0, text: 'Add a Clear button to the visualizer' }, modelEv(MODELS[2], H.T0), effortEv('high', H.T0 + 5),
      { type: 'thinking', agent: 'main', ts: H.T0 + 10, mid: 'm1', text: 'Let me look at how the panel is put together first.', durMs: 1200, tokens: 640 },
      { type: 'tool', agent: 'main', ts: H.T0 + 30, id: 'b1', name: 'Bash', kind: 'terminal', target: 'Run the tests', detail: 'Run the tests' },
      { type: 'tool', agent: 'main', ts: H.T0 + 40, id: 'r1', name: 'Read', kind: 'code', target: 'panel.js', detail: '{}' },
      { type: 'tool', agent: 'main', ts: H.T0 + 50, id: 'g1', name: 'Grep', kind: '', target: '“postMessage”', detail: '{}' },
    ];
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: scene });
    const seen = [await persona()];
    await live([sayEv(sage, 'Reading the panel before touching it. That is how you avoid surprises.', H.T0 + 60)]);
    await H.sleep(600);
    await shot('21-look-sage');
    for (const p of others) {
      await click(`.p-chip[data-id="${p.id}"]`);
      await live([sayEv(p, p.hello, H.T0 + 70, 'hello')]);
      await H.sleep(900);                                              // the stat bars slide, the hexagon bounces
      const v = await persona(), s = await snap();
      await shot('21-look-' + p.id);
      assert.deepEqual([v.look, v.name, v.tag], [p.id, p.label, p.tagline]);
      assert.deepEqual(v.stats, p.stats, p.id + ': stats');
      assert.deepEqual(v.bars, Object.values(p.stats).map(n => n + '%'), p.id + ': stat bars');
      assert.deepEqual(v.faces, [p.id], p.id + ': face');
      assert.equal(v.chips.filter(c => c.endsWith('✓')).join(), `${p.glyph} ${p.label} ✓`);
      assert.ok(v.backdrop, p.id + ': no backdrop on the stage');
      assert.ok(v.inside, p.id + ': the card runs off the side');
      assert.deepEqual(s.posted.at(-1), { cmd: 'persona', id: p.id });
      assert.equal(s.chat.at(-1), 'say: ' + p.hello);
      laidOut(s); clean(s);
      seen.push(v);
    }
    for (const k of ['accent', 'bg', 'hexStroke', 'hexFill']) assert.equal(new Set(seen.map(v => v[k])).size, PS.PERSONAS.length, 'two personalities share the same ' + k + ': ' + seen.map(v => v[k]).join(' | '));
    // picking the one that is already on says nothing
    const before = (await snap()).posted.length;
    await click('.p-chip[aria-checked="true"]');
    assert.equal((await snap()).posted.length, before);
  });

  test("a report is the hexagon talking as the personality: named, over the hexagon, in place of the thought it retells and of the thinking dots, and in the timeline", async () => {
    await open({ width: 300, height: 800 });
    const skeptic = PS.persona('skeptic');
    await post({ cmd: 'persona', id: 'skeptic', voice: { on: true, state: 'on', note: '', every: 10 } });
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: [{ type: 'prompt', agent: 'main', ts: H.T0, text: 'Fix the failing test' }] });
    assert.deepEqual((await snap()).chat, ['user: Fix the failing test', 'pending: ']);
    // a thought the personality is about to retell (told) is not a bubble: the dots stay until the report comes, and the thought is in the timeline
    await live([{ type: 'thinking', agent: 'main', ts: H.T0 + 2000, mid: 'm0', text: 'I should check how the test builds its fixture.', durMs: 1200, told: true }]);
    let s = await snap();
    assert.deepEqual(s.chat, ['user: Fix the failing test', 'pending: '], 'a thought that is being retold was shown as Claude wrote it');
    assert.equal(s.steps.at(-1), 'Thought');
    assert.match(await page(`document.querySelector('#timeline').textContent`), /I should check how the test builds its fixture\./, 'the thought as Claude wrote it is not in the timeline');
    const long = 'I read seventeen files before touching a test, which I am sure is fine. Now panel.js has the fix and the tests are running.';       // 24 words: Skeptic's longest report
    assert.equal(long.split(' ').length, 24);
    await live([sayEv(skeptic, long, H.T0 + 5000)]);
    await H.sleep(500);
    s = await snap();
    assert.deepEqual(s.chat.map(c => c.split(':')[0]), ['user', 'say'], 'the report did not take the place of the thinking dots');
    assert.equal(s.steps.at(-1), PS.persona('skeptic').label);
    assert.match(s.hex, /\bthinking\b/, 'a report changed what Claude is doing');
    const b = await page(`(() => { const m = document.querySelector('.msg.say'), t = m.querySelector('.msg-t'), u = document.querySelector('.msg.user'), c = document.querySelector('.chat-in');
      const cr = document.querySelector('.chat').getBoundingClientRect(), mr = m.getBoundingClientRect();
      return { who: getComputedStyle(m, '::before').content, inView: mr.top >= cr.top - 1 && mr.bottom <= cr.bottom + 1, room: Math.round(cr.height), tall: Math.round(mr.height), lines: Math.round(t.clientHeight / 17), centered: Math.abs(m.offsetLeft + m.offsetWidth / 2 - c.clientWidth / 2) < 4, wide: m.offsetWidth / c.clientWidth, userRight: u.offsetLeft + u.offsetWidth > c.clientWidth - 8, whole: t.scrollHeight <= t.clientHeight + 1, text: t.textContent, title: m.title,
        border: getComputedStyle(m).borderTopColor, accent: getComputedStyle(document.body).getPropertyValue('--tv-thinking').trim() }; })()`);
    assert.equal(b.who, JSON.stringify('◑ ' + PS.persona('skeptic').label));
    assert.ok(b.centered && b.userRight, 'the report is not centered over the hexagon, apart from your prompt on the right');
    assert.ok(b.wide > 0.82 && b.wide <= 0.93, 'a long report should use the wider bubble: ' + b.wide);
    assert.deepEqual([b.text, b.whole, b.title], [long, true, long], 'a report of 24 words is cut short in a 300px panel');
    assert.ok(b.inView, `the report (with its name) does not fit above Claude: part of it is off the top (${b.tall}px tall, ${b.lines} lines, in ${b.room}px)`);
    await shot('22-report');
    laidOut(s); clean(s);
    // Claude thinks on: the dots come back, under the report
    await live([{ type: 'thinking', agent: 'main', ts: H.T0 + 5200, mid: 'm0b', text: 'Now the second case.', durMs: 800, told: true }]);
    assert.deepEqual((await snap()).chat.map(c => c.split(':')[0]), ['user', 'say', 'pending']);
    // Claude carries on: a thought that is not retold (told is not set) is a bubble as before, its replies follow, and a report while the turn is over still shows
    await live([{ type: 'thinking', agent: 'main', ts: H.T0 + 5500, mid: 'm1', text: 'One more look.', durMs: 300 }, { type: 'text', agent: 'main', ts: H.T0 + 6000, mid: 'm1', text: 'Fixed it.' }, { type: 'turnEnd', agent: 'main', ts: H.T0 + 6000, mid: 'm1' },
      sayEv(skeptic, 'Your move. Maybe run the tests.', H.T0 + 6000, 'done')]);
    s = await snap();
    assert.deepEqual(s.chat.map(c => c.split(':')[0]), ['user', 'say', 'thought', 'reply', 'say']);
    assert.deepEqual(s.steps.slice(-5), ['Thought', 'Thought', 'Claude', 'Done', PS.persona('skeptic').label]);
    assert.equal(s.pill, 'done · 6.0s');
    clean(s);
  });

  test('the voice line says how the voice is doing; Mute, Add key and collapsing the card work and are remembered', async () => {
    await open({ width: 300, height: 800 });
    await post({ cmd: 'reset', mode: 'live', session: SESSION, events: backlog(demoFile) });
    const tall = await persona();
    await post({ cmd: 'persona', id: 'zen', voice: { on: true, state: 'needs-key', note: 'no Claude API key or sign-in was found', every: 80 } });
    let p = await persona();
    assert.deepEqual([p.look, p.voice, p.key, p.mute], ['zen', 'The voice needs a Claude API key', true, 'Mute']);
    await shot('23-voice-needs-key');
    await click('#p-key');
    assert.deepEqual((await snap()).posted.at(-1), { cmd: 'setKey' });
    await post({ cmd: 'persona', id: 'zen', voice: { on: true, state: 'error', note: '529 Overloaded', every: 80 } });
    assert.deepEqual([(await persona()).voice, (await persona()).key], ['Voice paused: 529 Overloaded', false]);
    await post({ cmd: 'persona', id: 'zen', voice: { on: true, state: 'on', note: '', every: 80 } });
    await click('#p-mute');
    p = await persona();
    assert.deepEqual([p.voice, p.mute, p.look], ['Voice muted', 'Unmute', 'zen']);
    assert.deepEqual((await snap()).posted.at(-1), { cmd: 'voice', on: false });
    await click('#p-mute');
    assert.deepEqual((await snap()).posted.at(-1), { cmd: 'voice', on: true });
    // collapsed: only the bar that names it is left, and the stage gets the room
    await click('#p-toggle');
    await H.sleep(700);
    p = await persona();
    const s = await snap();
    assert.deepEqual([p.open, p.cardHeight, s.state.pOpen, p.name], [false, 0, false, 'Laid-back yoga teacher']);
    assert.ok(p.stageHeight > tall.stageHeight + 30, `the stage only grew from ${tall.stageHeight}px to ${p.stageHeight}px`);
    assert.equal(await page(`document.getElementById('p-toggle').getAttribute('aria-expanded')`), 'false');
    laidOut(s); clean(s);
    await shot('24-personality-collapsed');
    await click('#p-toggle');
    assert.equal((await snap()).state.pOpen, true);
  });

  test('a wide panel: the card stays compact and every look lays out cleanly', LONG, async () => {
    await open({ width: 900, height: 700 });
    const { calls } = rush();
    for (const p of PS.PERSONAS) {
      await post({ cmd: 'persona', id: p.id });
      await post({ cmd: 'reset', mode: 'live', session: SESSION, events: calls.concat([sayEv(p, p.hello, H.T0 + 5000, 'hello')]) });
      const v = await persona(), s = await snap();
      if (p.id === 'gremlin' || p.id === 'hype') await shot('25-wide-' + p.id);
      assert.ok(v.cardHeight <= 110, `${p.id}: the card is ${v.cardHeight}px tall in a 900px panel`);
      assert.ok(v.pickedInSight && v.nameFits, p.id + ': the picked one is scrolled out of sight, or its name runs out of the bar');
      assert.deepEqual(v.names, ['Debugging', 'Patience', 'Chaos', 'Wisdom', 'Snark'], p.id + ': a wide panel has room for the full names');
      assert.ok(v.sheet.shown && v.sheet.level && v.sheet.width >= 124, p.id + ': stats sheet ' + JSON.stringify(v.sheet));
      assert.deepEqual(v.faces, [p.id]);
      laidOut(s); clean(s);
    }
  });

  const real = process.env.CLAUDE_VIZ_SKIP_REAL || !fs.existsSync(REAL_PROJECTS) ? [] : fs.readdirSync(REAL_PROJECTS)
    .map(d => path.join(REAL_PROJECTS, d)).filter(d => fs.statSync(d).isDirectory())
    .flatMap(d => T.sessionsIn(d)).sort((a, b) => b.mtime - a.mtime);
  test(`every real session on this machine (${real.length}) opens without errors`, { timeout: 600000, skip: !real.length && 'no transcripts found' }, async t => {
    await open();
    for (const [k, s] of real.entries()) {
      problems.length = 0;
      const events = backlog(s.file), id = s.id.slice(0, 8);
      const t0 = Date.now();
      await post({ cmd: 'reset', mode: 'live', session: { id: s.id, title: T.sessionTitle(s.file) }, events });
      const ms = Date.now() - t0;
      const v = await snap();
      assert.deepEqual(problems, [], id + ': errors in the page');
      assert.equal(v.sideways, false, id + ': the page scrolls sideways');
      assert.deepEqual(v.outside, [], id + ': pieces outside the panel');
      // (Claude's last move, not the last prompt: a turn that a finished background task started has no prompt,
      // and a session closed in the middle of one rightly still shows what was running)
      const last = [...events].reverse().find(e => e.agent === 'main' && /^(prompt|turnEnd|interrupt|thinking|text|tool|result)$/.test(e.type));
      if (last && /^(turnEnd|interrupt)$/.test(last.type)) assert.deepEqual([v.cards, v.docs, v.term], [0, 0, 0], id + ': leftovers after the turn ended');
      t.diagnostic(`${id}: ${events.length} events → ${v.steps.length} steps (${v.pending} still "running") in ${ms}ms · pill "${v.pill}"`);
      if (k < 3) await shot(`20-real-session-${k + 1}`);
    }
  });
});
