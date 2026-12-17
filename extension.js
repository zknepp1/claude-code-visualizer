// Claude Thinking Visualizer: VS Code extension host.
// Follows the newest Claude Code session for this workspace and streams its events to every
// open visualizer webview (sidebar view and/or editor tab). Replays are read in full and handed
// to the webview that asked, which plays them back itself.
// It also holds the visualizer's personality (src/personas.js) and its voice (src/voice.js): the hexagon's reports of
// what Claude is thinking and doing, written by Claude in the personality's character, which join the live events as `say` events.
'use strict';
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const T = require('./src/transcript');
const PS = require('./src/personas');
const { Voice } = require('./src/voice');
const C = require('./src/claude');

const POLL_MS = 350;          // tail cadence
const RESCAN_MS = 2000;       // how often to look for a newer session to follow
const KEY = 'claudeViz.apiKey';   // where "Set API Key" keeps the key, in VS Code's secret storage

class Hub {
  constructor(ctx) {
    this.ctx = ctx;
    this.views = new Set();     // webviews currently attached
    this.watch = null;          // SessionWatch for the live session
    this.liveFile = null;
    this.liveEvents = [];       // everything seen in the live session so far (for late-opening views)
    this.pinned = null;         // a session the user chose to follow instead of "newest"
    // The voice. Its reports join the live events, so a view opened later, Clear and the timeline treat them like
    // any other step. It only speaks while some view is on screen (each report is a paid API call).
    this.voice = new Voice({
      ask: C.makeAsk(() => (this.ctx.secrets ? this.ctx.secrets.get(KEY) : '')),
      emit: ev => { this.liveEvents.push(ev); this.broadcast({ cmd: 'live', events: [ev] }); },
      onState: () => this.broadcast(this.personaMsg()),
      watching: () => [...this.views].some(v => v.visible !== false),
      context: () => ({ project: path.basename(((vscode.workspace.workspaceFolders || [])[0] || { uri: { fsPath: '' } }).uri.fsPath),
        title: this.liveFile ? T.sessionTitle(this.liveFile) : '' }),
    });
    this.unsaved = {};                 // choices VS Code would not save (see setSetting): they hold for this window
    this.applyConfig();
    this.timer = setInterval(() => this.tick(), POLL_MS);
    this.rescanAt = 0;
  }
  // ---------- personality and voice ----------
  // the settings as they are now. Returns true if the personality is a different one.
  applyConfig() {
    const cfg = vscode.workspace.getConfiguration('claudeViz'), get = k => k in this.unsaved ? this.unsaved[k] : cfg.get(k);
    return this.voice.configure({ persona: PS.persona(get('personality')), on: get('voice') !== false, model: get('voiceModel') || C.DEFAULT_MODEL });
  }
  // settings changed (from a view, a command or the Settings editor): tell every view; a new personality says hello
  configChanged() {
    const changed = this.applyConfig();
    this.broadcast(this.personaMsg());
    if (changed) this.voice.greet();
  }
  // what a view needs to draw the personality: who it is, the ones to choose from, and how the voice is doing
  personaMsg() {
    const pub = p => ({ id: p.id, label: p.label, glyph: p.glyph, tagline: p.tagline, stats: p.stats });
    return { cmd: 'persona', id: this.voice.persona.id, list: PS.PERSONAS.map(pub), stats: PS.STATS, voice: this.voice.status() };
  }
  async setSetting(key, value) {
    try { await vscode.workspace.getConfiguration('claudeViz').update(key, value, vscode.ConfigurationTarget.Global); delete this.unsaved[key]; }
    catch (e) {
      // VS Code refuses a setting it doesn't know, and after an update of this extension it can still be running on
      // its saved copy of the old package.json. The choice still applies here; say how to make it stick, once.
      console.error('[claude-viz] could not save the ' + key + ' setting', e);
      this.unsaved[key] = value;
      if (!this.warned) {
        this.warned = true;
        vscode.window.showWarningMessage('Claude Visualizer: VS Code has not loaded this version\'s settings yet, so this choice only lasts until the window is reloaded. Run "Developer: Reload Window" to make choices stick.');
      }
    }
    this.configChanged();              // (the settings-changed event does the same; the second time finds nothing new)
  }
  async pickPersonality() {
    const bar = n => '▮'.repeat(Math.round(n / 20)) + '▯'.repeat(5 - Math.round(n / 20));
    const pick = await vscode.window.showQuickPick(PS.PERSONAS.map(p => ({
      label: p.glyph + ' ' + p.label, description: p.tagline + (p.id === this.voice.persona.id ? ' (current)' : ''),
      detail: PS.STATS.map(s => s.label + ' ' + bar(p.stats[s.key])).join('   '), id: p.id,
    })), { placeHolder: "Pick the visualizer's personality", matchOnDescription: true });
    if (pick) await this.setSetting('personality', pick.id);
  }
  async setApiKey() {
    if (!this.ctx.secrets) return;
    const v = await vscode.window.showInputBox({ title: "Claude Visualizer: API key for the personality's voice", password: true, ignoreFocusOut: true,
      prompt: "Paste an Anthropic API key. It is kept in VS Code's secret storage. Leave it empty to remove a stored key." });
    if (v === undefined) return;
    if (v.trim()) await this.ctx.secrets.store(KEY, v.trim()); else await this.ctx.secrets.delete(KEY);
    this.voice.retry();
    this.broadcast(this.personaMsg());
  }
  dispose() { clearInterval(this.timer); }

  candidateDirs() {
    const folders = (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
    const cfg = vscode.workspace.getConfiguration('claudeViz');
    if (cfg.get('followAllProjects') || !folders.length) return T.allProjectDirs();
    const dirs = T.projectDirsFor(folders);
    return dirs.length ? dirs : T.allProjectDirs();
  }
  newestSession() {
    let best = null;
    for (const d of this.candidateDirs()) for (const s of T.sessionsIn(d)) if (!best || s.mtime > best.mtime) best = s;
    return best;
  }
  follow(file) {
    if (file === this.liveFile) return;
    this.liveFile = file;
    this.liveEvents = [];
    this.voice.reset();
    this.watch = file ? new T.SessionWatch(file, evs => { this.voice.mark(evs); this.liveEvents.push(...evs); this.broadcast({ cmd: 'live', events: evs }); this.voice.feed(evs); }) : null;
    // (voice.mark: a thought the personality is about to retell is flagged, so views show its report in the thought's place)
    // read the backlog silently, then tell every view to start over from it (the voice takes it as background)
    if (this.watch) { const send = this.watch.emit; this.watch.emit = evs => { this.liveEvents.push(...evs); this.voice.feed(evs, true); }; this.watch.poll(); this.watch.emit = send; }
    this.broadcast(this.resetMsg());
  }
  resetMsg() {
    return { cmd: 'reset', mode: 'live', session: this.liveFile ? { id: path.basename(this.liveFile, '.jsonl'), title: T.sessionTitle(this.liveFile) } : null,
      events: this.liveEvents, pinned: !!this.pinned };
  }
  // Clear: forget what the live session has shown so far, in every view. It is still followed, so whatever happens
  // next appears as usual. (Only the picture is cleared: the transcript is untouched, and Replay still plays all of it.)
  // The model and effort level Claude is on are kept, so the hexagon keeps its look; they are only announced again
  // when they change.
  clear() {
    const last = type => this.liveEvents.filter(e => e.type === type && e.agent === 'main').pop();
    this.liveEvents = [last('model'), last('effort')].filter(Boolean);
    this.broadcast(this.resetMsg());
  }
  tick() {
    const now = Date.now();
    if (now >= this.rescanAt) {
      this.rescanAt = now + RESCAN_MS;
      if (this.pinned) this.follow(this.pinned);
      else { const s = this.newestSession(); if (s) this.follow(s.file); }
    }
    if (this.watch && this.views.size) this.watch.poll();
    this.voice.consider();
  }
  broadcast(msg) { for (const v of this.views) v.webview.postMessage(msg); }

  attach(host) {           // host: WebviewView or WebviewPanel
    const wv = host.webview;
    wv.options = { enableScripts: true, localResourceRoots: [vscode.Uri.file(path.join(this.ctx.extensionPath, 'media'))] };
    wv.html = this.html(wv);
    this.views.add(host);
    wv.onDidReceiveMessage(m => this.onMessage(host, m));
    host.onDidDispose(() => this.views.delete(host));
  }
  onMessage(host, m) {
    if (m.cmd === 'ready' || m.cmd === 'live') { if (this.watch) this.watch.poll(); host.webview.postMessage(this.personaMsg()); host.webview.postMessage(this.resetMsg()); }
    else if (m.cmd === 'persona') { if (PS.PERSONAS.some(p => p.id === m.id)) this.setSetting('personality', m.id); }
    else if (m.cmd === 'voice') this.setSetting('voice', !!m.on);
    else if (m.cmd === 'setKey') vscode.commands.executeCommand('claudeViz.setApiKey');
    else if (m.cmd === 'pick') vscode.commands.executeCommand('claudeViz.pickSession', host);
    else if (m.cmd === 'replayCurrent' && this.liveFile) this.replay(host, this.liveFile);
    else if (m.cmd === 'unpin') { this.pinned = null; this.rescanAt = 0; }
    else if (m.cmd === 'clear') { if (this.watch) this.watch.poll(); this.clear(); }      // (poll first: clear everything up to now)
  }
  replay(host, file) {
    const events = T.readSession(file);
    host.webview.postMessage({ cmd: 'reset', mode: 'replay', session: { id: path.basename(file, '.jsonl'), title: T.sessionTitle(file) }, events });
  }

  async pickSession(host) {
    const all = [];
    for (const d of T.allProjectDirs()) all.push(...T.sessionsIn(d));
    all.sort((a, b) => b.mtime - a.mtime);
    const items = all.slice(0, 80).map(s => ({
      label: T.sessionTitle(s.file) || s.id, description: ago(s.mtime), detail: s.project, s
    }));
    const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Pick a Claude Code session', matchOnDetail: true });
    if (!pick) return;
    const how = await vscode.window.showQuickPick([
      { label: '$(play) Replay it', v: 'replay' }, { label: '$(eye) Follow it live', v: 'follow' }], { placeHolder: pick.label });
    if (!how) return;
    if (how.v === 'follow') { this.pinned = pick.s.file; this.follow(pick.s.file); return; }
    const target = host && this.views.has(host) ? host : [...this.views][0];
    if (target) this.replay(target, pick.s.file);
  }

  html(wv) {
    const u = f => wv.asWebviewUri(vscode.Uri.file(path.join(this.ctx.extensionPath, 'media', f)));
    const nonce = [...Array(24)].map(() => Math.random().toString(36)[2]).join('');
    // the personality is in the page from the start, so it opens in the right colors (data-boot: see panel.js)
    const boot = JSON.stringify(this.personaMsg()).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${wv.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${wv.cspSource};">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${u('tv-kit.css')}"><link rel="stylesheet" href="${u('panel.css')}">
<title>Claude Visualizer</title></head><body data-look="${this.voice.persona.id}" data-boot="${boot}">
<header class="bar">
  <span class="mode" id="mode">live</span><span class="title" id="title">Waiting for a Claude Code session…</span>
  <span class="grow"></span>
  <button id="b-clear" title="Clear what's shown. New activity still appears.">Clear</button>
  <button id="b-replay" title="Replay this session from the start">Replay</button>
  <button id="b-pick" title="Pick another session">Sessions…</button>
</header>
<div class="controls" id="controls" hidden>
  <button id="c-play" aria-label="Play or pause">⏸</button>
  <select id="c-speed" aria-label="Playback speed"><option value="1">1×</option><option value="2" selected>2×</option><option value="4">4×</option><option value="10">10×</option></select>
  <input type="range" id="c-seek" min="0" max="0" value="0" aria-label="Position">
  <span class="pos" id="c-pos">0 / 0</span>
  <button id="c-live" title="Back to the live session">Live</button>
</div>
<section class="persona" id="persona">
  <button class="p-toggle" id="p-toggle" aria-expanded="true" aria-controls="p-card" title="The visualizer's personality: how it looks and how it talks to you"><span class="p-glyph" id="p-glyph" aria-hidden="true"></span><b id="p-name"></b><span class="p-tag" id="p-tag"></span><span class="chev" aria-hidden="true">▾</span></button>
  <div class="p-card" id="p-card">
    <div class="p-pick" id="p-pick" role="radiogroup" aria-label="Personality"></div>
    <div class="p-voice"><span class="p-vtext" id="p-voice"></span><button id="p-key" hidden title="Store an Anthropic API key for the voice">Add key…</button><button id="p-mute" aria-pressed="false" title="Stop or start the personality's reports. The look stays, and Claude's thoughts show as written.">Mute</button></div>
  </div>
</section>
<main class="stage" id="stage"></main>
<section class="timeline-wrap">
  <div class="tl-head"><button class="tl-toggle" id="t-toggle" aria-expanded="true" aria-controls="timeline" title="Show or hide the timeline"><span class="chev" aria-hidden="true">▾</span>Timeline<span class="tl-count" id="t-count"></span></button><label><input type="checkbox" id="t-sub" checked> sub-agent steps</label></div>
  <ol class="timeline" id="timeline"></ol>
</section>
<script nonce="${nonce}" src="${u('tv-kit.js')}"></script>
<script nonce="${nonce}" src="${u('panel.js')}"></script>
</body></html>`;
  }
}

function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago'; return Math.round(s / 86400) + 'd ago';
}

function activate(ctx) {
  const hub = new Hub(ctx);
  ctx.subscriptions.push({ dispose: () => hub.dispose() });
  ctx.subscriptions.push(vscode.window.registerWebviewViewProvider('claudeViz.panel',
    { resolveWebviewView: view => hub.attach(view) }, { webviewOptions: { retainContextWhenHidden: true } }));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeViz.openInEditor', () => {
    const panel = vscode.window.createWebviewPanel('claudeViz.editor', 'Claude Visualizer', vscode.ViewColumn.Beside, { enableScripts: true, retainContextWhenHidden: true });
    panel.iconPath = vscode.Uri.file(path.join(ctx.extensionPath, 'media', 'icon.svg'));
    hub.attach(panel);
  }));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeViz.pickSession', host => hub.pickSession(host)));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeViz.followLatest', () => { hub.pinned = null; hub.rescanAt = 0; }));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeViz.clear', () => { if (hub.watch) hub.watch.poll(); hub.clear(); }));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeViz.pickPersonality', () => hub.pickPersonality()));
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeViz.setApiKey', () => hub.setApiKey()));
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('claudeViz')) hub.configChanged(); }));
  return { hub };          // (for the tests: they give the voice a stand-in for the Claude API)
}
function deactivate() {}
module.exports = { activate, deactivate };
